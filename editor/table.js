import { gridTools } from './grid-tools.js'
import { renderCell, cellInput } from './visual.js'
import { WidgetType } from '@codemirror/view'
import { applyLayout, gridLimits } from '../static/table-layout.js'
import { element, Grip, trackPointer, transact } from './drag.js'
import { escapeCell, splitCells } from './markdown.js'

function size(value, axis) {
  const [min, max] = gridLimits[axis]
  return Math.max(min, Math.min(max, Math.round(value)))
}

export class Grid extends WidgetType {
  constructor(doc, block, rows) {
    super()
    this.block = block
    this.rows = rows
    this.source = doc.sliceString(block.from, block.to)
  }
  eq(other) {
    return this.block.from === other.block.from && this.source === other.source
  }
  toDOM(view) {
    const { rows, block } = this
    const wrap = element('div', 'grid-block')
    wrap.dataset.at = block.from
    wrap.append(new Grip(block.from).toDOM(view))
    const scroll = element('div', 'grid-scroll')
    const table = element('table', 'grid-table')
    const width = rows[0].length
    table.style.setProperty('--grid-min', width * 64 + 'px')
    scroll.append(table)
    wrap.append(scroll)
    function layout(code) {
      const insert = code ? `<!--xmq-grid:${code}-->\n` : ''
      transact(view, { changes: { from: block.from, to: block.content, insert } })
    }
    if (block.layout) {
      const reset = element('button', 'grid-reset', '让表格自动调整行高和列宽')
      reset.type = 'button'
      reset.textContent = '↺'
      reset.onclick = () => layout('')
      wrap.append(reset)
    }
    function resize(e, r, c, axis) {
      if (e.button !== 0 || view.state.readOnly) return
      e.preventDefault()
      e.stopPropagation()
      wrap.querySelector('input')?.blur()
      if (!wrap.isConnected) return
      const horizontal = axis === 'width'
      const widths = horizontal
        ? Array.from(table.rows[0].cells, (cell) => size(cell.getBoundingClientRect().width, 'width'))
        : Array.from({ length: width }, (_, i) => block.layout?.widths[i] || 0)
      const heights = rows.map((_, i) => block.layout?.heights[i] || 0)
      const base = horizontal ? widths[c] : table.rows[r].getBoundingClientRect().height
      let changed = false
      wrap.classList.add('resizing-' + axis)
      trackPointer(
        view,
        e,
        (ev) => {
          const delta = horizontal ? ev.clientX - e.clientX : ev.clientY - e.clientY
          const next = size(base + delta, axis)
          changed = next !== Math.round(base)
          if (horizontal) widths[c] = next
          else heights[r] = next
          applyLayout(table, { widths, heights })
          view.requestMeasure()
        },
        (commit) => {
          wrap.classList.remove('resizing-' + axis)
          if (commit && changed) {
            const left = scroll.scrollLeft
            layout(widths.join(',') + ';' + heights.join(','))
            const next = view.dom.querySelector(`.grid-block[data-at="${block.from}"] .grid-scroll`)
            if (next) next.scrollLeft = left
          } else applyLayout(table, block.layout ?? { widths: [], heights: [] })
          view.requestMeasure()
        }
      )
    }
    function edit(cell, r, c) {
      if (view.state.readOnly || cell.querySelector('input')) return
      const data = rows[r][c]
      const { from, to } = data
      const { text, start, end, css } = cellInput(view.state, data)
      const input = element('input', 'grid-input', `第 ${r + 1} 行第 ${c + 1} 列`)
      if (css) input.classList.add(css)
      input.defaultValue = text
      cell.append(input)
      input.onblur = () => {
        input.onblur = null
        input.remove()
        if (!wrap.isConnected || input.value === text || view.state.readOnly) return
        let value = escapeCell(input.value)
        if (value && css) value = data.text.slice(0, start - from) + value + data.text.slice(end - from)
        if (view.state.sliceDoc(to, to + 1) === '|' && /(^|[^\\])(\\\\)*\\$/.test(value)) value += ' '
        if (view.state.sliceDoc(from, to) === data.text)
          transact(view, { changes: { from, to, insert: value } })
      }
      input.onkeydown = (e) => {
        if (e.isComposing) return
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') return
        e.stopPropagation()
        if (!['Enter', 'Escape', 'Tab'].includes(e.key)) return
        e.preventDefault()
        if (e.key === 'Escape') input.value = text
        input.blur()
        const idx = r * width + c + (e.shiftKey ? -1 : 1)
        if (e.key === 'Tab' && idx >= 0 && idx < rows.length * width) {
          const grid = view.dom.querySelector(`.grid-block[data-at="${block.from}"] table`)
          grid?.rows[Math.floor(idx / width)]?.cells[idx % width]?.click()
        } else view.focus()
      }
      input.focus()
      input.select()
    }
    const align = splitCells(view.state.doc.line(view.state.doc.lineAt(block.content).number + 1).text).map(
      ({ text }) => (text.endsWith(':') ? (text.startsWith(':') ? 'center' : 'right') : 'left')
    )
    for (const [r, row] of rows.entries()) {
      const tr = table.insertRow()
      for (const [c, data] of row.entries()) {
        const cell = document.createElement(r ? 'td' : 'th')
        cell.style.textAlign = align[c]
        tr.append(cell)
        renderCell(cell, view.state, data)
        cell.onpointerdown = (e) => {
          if (e.target !== cell || !wrap.querySelector('input')) return
          e.preventDefault()
          wrap.querySelector('input').blur()
          const next = view.dom.querySelector(`.grid-block[data-at="${block.from}"] table`)
          next?.rows[r]?.cells[c]?.click()
        }
        cell.tabIndex = 0
        cell.onclick = (e) => {
          if (e.target === cell) edit(cell, r, c)
        }
        cell.onkeydown = (e) => {
          if (e.target === cell && e.key === 'Enter') {
            e.preventDefault()
            edit(cell, r, c)
          }
        }
        for (const axis of ['width', 'height']) {
          const handle = element(
            'span',
            'grid-' + axis,
            axis === 'width' ? '左右拖动改变列宽' : '上下拖动改变行高'
          )
          handle.onpointerdown = (e) => resize(e, r, c, axis)
          cell.append(handle)
        }
      }
    }
    if (block.layout) applyLayout(table, block.layout)
    gridTools(view, wrap, table, this, layout)
    return wrap
  }
}
