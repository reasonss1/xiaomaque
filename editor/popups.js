const overlays = new WeakMap()

export function closePopup(view) {
  overlays.get(view)?.()
}

export function button(label, icon, action) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  if (icon) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    const use = document.createElementNS(ns, 'use')
    svg.setAttribute('aria-hidden', 'true')
    use.setAttribute('href', 'icons.svg#' + icon)
    svg.append(use)
    b.prepend(svg)
  }
  b.onclick = action
  return b
}

export function notice(view, message) {
  if (!view.dom.isConnected) return
  const host = view.dom.parentElement
  host.querySelector('.editor-notice')?.remove()
  const box = document.createElement('div')
  box.className = 'editor-notice'
  box.setAttribute('role', 'status')
  box.textContent = message
  host.append(box)
  setTimeout(() => box.remove(), 2200)
}

export async function copyText(view, text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    notice(view, '无法访问剪贴板，原内容已保留')
    return false
  }
}

// Attach outside the editable DOM. A popover stays above scrollers, including
// when the editor itself is inside a modal dialog.
export function menu(view, anchor, items, highlight = []) {
  closePopup(view)
  const doc = view.state.doc
  const box = document.createElement('div')
  box.className = 'block-menu'
  box.setAttribute('role', 'group')
  box.setAttribute('aria-label', '内容块操作')
  const bounds = anchor.getBoundingClientRect()
  const controller = new AbortController()
  const listen = (target, type, handler) =>
    target.addEventListener(type, handler, { signal: controller.signal, capture: true })
  for (const line of highlight) line.classList.add('picked-block')
  anchor.setAttribute('aria-expanded', 'true')
  function close() {
    controller.abort()
    for (const line of highlight) line.classList.remove('picked-block')
    anchor.setAttribute('aria-expanded', 'false')
    box.remove()
    overlays.delete(view)
  }
  overlays.set(view, close)
  view.dom.parentElement.append(box)
  if (box.showPopover) {
    box.popover = 'manual'
    box.showPopover()
  }
  function show(rows, title) {
    box.replaceChildren()
    if (title) {
      const back = button(title, 'chevron-left', () => show(items))
      back.className = 'menu-back'
      box.append(back)
    }
    for (const item of rows) {
      if (item === null) {
        box.append(document.createElement('hr'))
        continue
      }
      if (!item) continue
      const [id, label, icon, act, hint] = item
      const sub = Array.isArray(act)
      const b = button(label, icon, () => {
        if (view.state.doc !== doc || view.state.readOnly || !anchor.isConnected) return close()
        if (sub) return show(act, label)
        close()
        act()
      })
      b.dataset.action = id
      if (sub || hint) {
        const note = document.createElement('small')
        note.textContent = sub ? '›' : hint
        b.append(note)
      }
      box.append(b)
    }
    box.style.left = Math.max(8, Math.min(bounds.left, window.innerWidth - box.offsetWidth - 8)) + 'px'
    const y =
      bounds.bottom + 5 + box.offsetHeight <= innerHeight
        ? bounds.bottom + 5
        : bounds.top - box.offsetHeight - 5
    box.style.top = Math.max(8, Math.min(y, innerHeight - box.offsetHeight - 8)) + 'px'
    box.scrollTop = 0
    box.querySelector('button').focus({ preventScroll: true })
  }
  show(items)
  listen(document, 'pointerdown', (e) => {
    if (!box.contains(e.target)) close()
  })
  listen(window, 'resize', close)
  listen(view.scrollDOM, 'scroll', () => {
    // A queued scroll event may arrive after a tap has opened the menu.
    const now = anchor.getBoundingClientRect()
    if (!anchor.isConnected || Math.abs(bounds.top - now.top) > 2 || Math.abs(bounds.left - now.left) > 2)
      close()
  })
  box.onkeydown = (e) => {
    if (e.isComposing) return
    const keys = ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']
    if (!keys.includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const buttons = [...box.querySelectorAll('button')]
    if (e.key === 'Escape') {
      close()
      view.focus()
      return
    }
    if (e.key === 'ArrowLeft') return show(items)
    const index = buttons.indexOf(document.activeElement)
    if (e.key === 'ArrowRight') {
      if (buttons[index]?.querySelector('small')?.textContent === '›') buttons[index].click()
      return
    }
    const delta = e.key === 'ArrowUp' || e.shiftKey ? -1 : 1
    buttons[(index + delta + buttons.length) % buttons.length].focus()
  }
}

export function dialog(view, title, cls) {
  closePopup(view)
  const d = document.createElement('dialog')
  d.className = 'editor-dialog ' + cls
  d.setAttribute('aria-label', title)
  const head = document.createElement('header')
  head.textContent = title
  const close = button('', 'x', () => d.close())
  close.setAttribute('aria-label', '关闭')
  head.append(close)
  d.append(head)
  document.body.append(d)
  const cleanup = () => {
    d.remove()
    overlays.delete(view)
  }
  overlays.set(view, cleanup)
  d.onclose = () => {
    if (!d.isConnected) return
    cleanup()
    if (view.dom.isConnected) view.focus()
  }
  d.onclick = (e) => {
    if (e.target !== d) return
    const r = d.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close()
  }
  return d
}
