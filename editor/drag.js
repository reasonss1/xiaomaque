import { openBlockMenu } from './block-menu.js'
import { isolateHistory } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import { WidgetType } from '@codemirror/view'
import { blocks, reorder } from './markdown.js'

export function element(tag, className, label) {
  const el = document.createElement(tag)
  el.className = className
  if (label) {
    el.title = label
    el.setAttribute('aria-label', label)
  }
  return el
}

export function transact(view, spec) {
  if (!spec || view.state.readOnly) return
  view.dispatch({ ...spec, annotations: isolateHistory.of('full'), userEvent: 'input.block' })
  view.focus()
}

// A gesture is one undo step. Never write temporary mouse positions to the document.
export function trackPointer(view, event, move, end) {
  const { pointerId, currentTarget: handle } = event
  const doc = view.state.doc
  const controller = new AbortController()
  const on = (type, fn) => window.addEventListener(type, fn, { signal: controller.signal, capture: true })
  function finish(commit) {
    if (controller.signal.aborted) return
    controller.abort()
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
    end(commit && view.dom.isConnected && doc === view.state.doc && !view.state.readOnly)
  }
  handle.setPointerCapture(pointerId)
  on('pointermove', (e) => {
    if (e.pointerId === pointerId) {
      if (!handle.isConnected || doc !== view.state.doc) return finish(false)
      move(e)
    }
  })
  on('pointerup', (e) => {
    if (e.pointerId === pointerId) finish(true)
  })
  on('pointercancel', () => finish(false))
  on('blur', () => finish(false))
  on('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
    }
    finish(false)
  })
}

export class Grip extends WidgetType {
  constructor(from) {
    super()
    this.from = from
  }
  eq(other) {
    return this.from === other.from
  }
  toDOM(view) {
    const grip = element('button', 'block-grip', '点击打开内容块菜单，拖动移动，也可按 Alt + ↑ 或 ↓')
    grip.type = 'button'
    grip.contentEditable = 'false'
    const getBlocks = () => {
      const { state } = view
      const tree = ensureSyntaxTree(state, state.doc.length, 80)
      if (!tree || state.readOnly) return
      const items = blocks(state.doc, tree)
      const index = items.findIndex((b) => b.from === this.from && b.movable)
      if (index >= 0) return { items, index }
    }
    grip.setAttribute('aria-expanded', 'false')
    let dragged = false
    grip.onclick = (e) => {
      e.stopPropagation()
      e.preventDefault()
      if (dragged && e.detail) return
      const data = getBlocks()
      if (data) openBlockMenu(view, grip, data)
    }
    grip.onkeydown = (e) => {
      if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      const data = getBlocks()
      if (data)
        transact(
          view,
          reorder(view.state.doc, data.items, data.index, data.index + (e.key === 'ArrowUp' ? -1 : 2))
        )
    }
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      dragged = false
      const data = getBlocks()
      if (!data) return
      const { items, index } = data
      let first = index,
        last = index
      while (items[first - 1]?.movable) first--
      while (items[last + 1]?.movable) last++
      const line = element('div', 'block-drop')
      line.hidden = true
      view.dom.append(line)
      view.dom.classList.add('block-moving')
      let before = index
      const bounds = (b) => [view.lineBlockAt(b.from).top, view.lineBlockAt(b.to).bottom]
      trackPointer(
        view,
        e,
        (ev) => {
          if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) {
            before = index
            line.hidden = true
            return
          }
          dragged = true
          const rect = view.scrollDOM.getBoundingClientRect()
          if (ev.clientY < rect.top + 25) view.scrollDOM.scrollTop -= 22
          if (ev.clientY > rect.bottom - 25) view.scrollDOM.scrollTop += 22
          const y = ev.clientY - view.documentTop
          let low = first,
            high = last + 1
          while (low < high) {
            const mid = (low + high) >> 1
            const [top, bottom] = bounds(items[mid])
            if (y < (top + bottom) / 2) high = mid
            else low = mid + 1
          }
          before = low
          line.hidden = before === index || before === index + 1
          const pos = before <= last ? bounds(items[before])[0] : bounds(items[last])[1]
          line.style.top = view.documentTop + pos + 'px'
          line.style.left = rect.left + 32 + 'px'
          line.style.width = Math.max(0, rect.width - 55) + 'px'
        },
        (commit) => {
          if (!commit) dragged = true
          line.remove()
          view.dom.classList.remove('block-moving')
          if (commit) transact(view, reorder(view.state.doc, items, index, before))
        }
      )
    }
    return grip
  }
}
