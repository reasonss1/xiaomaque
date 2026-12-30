import { button, dialog, menu, notice, copyText } from './popups.js'
import { transact } from './drag.js'
import { splitCells } from './markdown.js'
import { gridLimits } from '../static/table-layout.js'

export function gridTools(view, wrap, table, { block, rows, source }, layout) {
  const bar = document.createElement('div')
  bar.className = 'grid-actions'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', '表格工具')
  const cols = rows[0].length
  const count = rows.length
  const widths = Array.from({ length: cols }, (_, i) => block.layout?.widths[i] || 0)
  const heights = Array.from({ length: count }, (_, i) => block.layout?.heights[i] || 0)
  let row = 0,
    col = 0
  function pick(e) {
    const cell = e.target.closest('td,th')
    if (!cell) return
    row = cell.parentElement.rowIndex
    col = cell.cellIndex
    wrap.dataset.cell = [row, col].join(',')
  }
  table.addEventListener('pointerdown', pick, true)
  table.addEventListener('focusin', pick)
  const size = (w) => Math.max(64, Math.min(1200, Math.round(w)))
  function resize(equal) {
    const width = table.parentElement.clientWidth - 6
    let next = Array(cols).fill(size(width / cols))
    if (!equal) {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.font = getComputedStyle(table.rows[0].cells[0]).font || '15px sans-serif'
      next = next.map((_, i) =>
        size(Math.max(...Array.from(table.rows, (r) => ctx.measureText(r.cells[i].textContent).width + 42)))
      )
      const sum = next.reduce((a, b) => a + b, 0)
      const factor =
        width <= 64 * cols || sum <= 64 * cols ? 1 : Math.min(1, (width - 64 * cols) / (sum - 64 * cols))
      next = next.map((w) => size(64 + (w - 64) * factor))
    }
    layout(next.join(',') + ';' + heights.join(','))
  }
  function expand() {
    const d = dialog(view, '表格预览', 'grid-large')
    const area = document.createElement('div')
    area.className = 'grid-scroll'
    const enlarged = table.cloneNode(true)
    for (const el of enlarged.querySelectorAll('input,.grid-width,.grid-height')) el.remove()
    for (const cell of enlarged.querySelectorAll('td,th')) cell.removeAttribute('tabindex')
    area.append(enlarged)
    d.append(area)
    d.showModal()
  }
  function change(action) {
    const { from, content, to } = block
    if (view.state.sliceDoc(from, to) !== source) return
    const lines = view.state.sliceDoc(content, to).split('\n')
    const delim = splitCells(lines[1]).map((c) => c.text)
    const data = rows.map((r) => r.map((c) => c.text))
    const ws = widths.slice(),
      hs = heights.slice()
    if (action === 'row') {
      data.splice(row + 1, 0, Array(cols).fill(''))
      hs.splice(row + 1, 0, 0)
    } else if (action === 'col') {
      for (const r of data) r.splice(col + 1, 0, '')
      delim.splice(col + 1, 0, '---')
      ws.splice(col + 1, 0, ws[col])
    } else if (action === 'remove-row') {
      if (!row || !confirm('删除第 ' + (row + 1) + ' 行及其内容？可撤销。')) return
      data.splice(row, 1)
      hs.splice(row, 1)
    } else if (action === 'remove-col') {
      if (cols === 1 || !confirm('删除第 ' + (col + 1) + ' 列及其内容？可撤销。')) return
      for (const r of data) r.splice(col, 1)
      delim.splice(col, 1)
      ws.splice(col, 1)
    } else {
      delim[col] = { left: ':---', center: ':---:', right: '---:' }[action]
    }
    if (data.length > gridLimits.rows || ws.length > gridLimits.cols || ws.length * data.length > 2500)
      return notice(view, '表格已达到可视化编辑上限')
    const prefix = block.layout ? '<!--xmq-grid:' + ws.join(',') + ';' + hs.join(',') + '-->\n' : ''
    data.splice(1, 0, delim)
    const body = data.map((r) => '| ' + r.join(' | ') + ' |').join('\n')
    if (body.length > 128 * 1024) return notice(view, '表格过大，未修改')
    transact(view, { changes: { from, to, insert: prefix + body } })
  }
  function menuItems() {
    const n = '第 ' + (col + 1) + ' 列'
    return [
      ['row', '下方插入行', 'plus', () => change('row'), '第 ' + (row + 1) + ' 行'],
      ['col', '右侧插入列', 'plus', () => change('col'), n],
      [
        'align',
        n + '对齐',
        'align-left',
        [
          ['left', '左对齐', 'align-left', () => change('left')],
          ['center', '居中对齐', 'columns-2', () => change('center')],
          ['right', '右对齐', 'arrow-right', () => change('right')],
        ],
      ],
      ['reset', '恢复自动尺寸', 'rotate-ccw', () => layout('')],
      [
        'copy',
        '复制到电子表格',
        'copy',
        async () => {
          if (
            await copyText(
              view,
              Array.from(table.rows, (r) => Array.from(r.cells, (c) => c.textContent).join('\t')).join('\n')
            )
          )
            notice(view, '已复制，可粘贴到电子表格')
        },
      ],
      row > 0 && ['remove-row', '删除第 ' + (row + 1) + ' 行', 'trash', () => change('remove-row')],
      cols > 1 && ['remove-col', '删除' + n, 'trash', () => change('remove-col')],
    ]
  }
  function settings() {
    menu(view, bar.querySelector('[data-grid=settings]'), menuItems(), [wrap])
  }
  for (const [id, label, icon, fn] of [
    ['equal', '列等宽', 'columns-2', () => resize(true)],
    ['fit', '自适应宽度', 'table', () => resize(false)],
    ['expand', '放大表格', 'scan-eye', expand],
    ['settings', '表格设置', 'settings', settings],
  ]) {
    const b = button(id === 'equal' || id === 'fit' ? label : '', icon, () => {
      if (view.state.readOnly) return
      wrap.querySelector('.grid-input')?.blur()
      if (!wrap.isConnected) {
        const current = view.dom.querySelector('.grid-block[data-at="' + block.from + '"]')
        if (current) {
          current.dataset.cell = [row, col].join(',')
          current.querySelector('[data-grid=' + id + ']')?.click()
        }
        return
      }
      if (wrap.dataset.cell) [row, col] = wrap.dataset.cell.split(',').map(Number)
      fn()
    })
    if (id === 'settings') b.menuItems = menuItems
    b.title = label
    b.dataset.grid = id
    b.setAttribute('aria-label', label)
    b.onmousedown = (e) => e.preventDefault()
    bar.append(b)
  }
  wrap.append(bar)
}
