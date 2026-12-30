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

// Keep all levels in one popover above the editor, including inside a modal.
export function menu(view, anchor, items, highlight = []) {
  closePopup(view)
  const doc = view.state.doc
  const bounds = anchor.getBoundingClientRect()
  const host = document.createElement('div')
  host.className = 'block-cascade'
  const panels = []
  const controller = new AbortController()
  const listen = (target, type, handler) =>
    target.addEventListener(type, handler, { signal: controller.signal, capture: true })
  const widths = [224, 208, 176]
  const gap = 5,
    edge = 8
  const room = innerWidth - edge * 2
  const stack = room < widths.reduce((a, b) => a + b + gap)
  const left = Math.max(edge, Math.min(bounds.left, innerWidth - edge - widths[0]))
  // Choose the direction once, so a third column never covers the first.
  const spare = widths[1] + widths[2] + gap * 2
  const reverse =
    !stack && left + widths[0] + spare > innerWidth - edge && left + widths[0] / 2 > innerWidth / 2
  const origin = stack
    ? left
    : reverse
      ? Math.max(left, edge + spare)
      : Math.min(left, innerWidth - edge - widths[0] - spare)
  let timer
  function trim(length) {
    clearTimeout(timer)
    while (panels.length > length) {
      const { box, trigger } = panels.pop()
      trigger?.setAttribute('aria-expanded', 'false')
      box.remove()
    }
    if (panels.length) panels.at(-1).box.hidden = false
  }
  function close() {
    controller.abort()
    trim(0)
    for (const line of highlight) line.classList.remove('picked-block')
    anchor.setAttribute('aria-expanded', 'false')
    host.remove()
    overlays.delete(view)
  }
  function back(level) {
    if (!level) return
    const { trigger } = panels[level]
    trim(level)
    trigger.focus({ preventScroll: true })
  }
  function valid() {
    return view.state.doc === doc && !view.state.readOnly && anchor.isConnected && host.isConnected
  }
  function show(rows, title, trigger) {
    const level = panels.length
    const parent = panels.at(-1)?.box
    const box = document.createElement('div')
    box.className = 'block-menu'
    box.setAttribute('role', 'menu')
    box.setAttribute('aria-label', title)
    box.style.width = Math.min(room, stack ? widths[0] : widths[level]) + 'px'
    panels.push({ box, trigger })
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'true')
      if (stack) {
        const previous = button(title, 'chevron-left', () => back(level))
        previous.className = 'menu-back'
        previous.setAttribute('role', 'menuitem')
        box.append(previous)
        parent.hidden = true
      }
    }
    for (const item of rows) {
      if (item === null) {
        box.append(document.createElement('hr'))
        continue
      }
      if (!item) continue
      const [id, label, icon, act, hint] = item
      const sub = Array.isArray(act)
      function expand(focus) {
        clearTimeout(timer)
        if (!valid()) return close()
        if (panels[level + 1]?.trigger !== b) {
          trim(level + 1)
          show(act, label, b)
        }
        if (focus) panels[level + 1].box.querySelector('[data-action]').focus({ preventScroll: true })
      }
      const b = button(label, icon, () => {
        if (!valid()) return close()
        if (sub) return expand(true)
        close()
        act()
      })
      b.dataset.action = id
      b.setAttribute('role', 'menuitem')
      if (sub) {
        b.setAttribute('aria-haspopup', 'menu')
        b.setAttribute('aria-expanded', 'false')
      }
      if (sub || hint) {
        const note = document.createElement('small')
        note.textContent = sub ? (reverse ? '‹' : '›') : hint
        b.append(note)
      }
      if (!stack)
        b.onpointerenter = (e) => {
          if (e.pointerType !== 'mouse') return
          clearTimeout(timer)
          const child = panels[level + 1]
          if (child?.trigger === b) return
          // Allow diagonal travel across neighbouring rows on the way to a submenu.
          timer = setTimeout(
            () => {
              if (!b.isConnected) return
              b.focus({ preventScroll: true })
              if (sub) expand(false)
              else trim(level + 1)
            },
            child ? 220 : 90
          )
        }
      box.append(b)
    }
    host.append(box)
    const ref = trigger && !stack ? trigger.getBoundingClientRect() : bounds
    const x =
      !level || stack
        ? origin
        : reverse
          ? parent.offsetLeft - gap - box.offsetWidth
          : parent.offsetLeft + parent.offsetWidth + gap
    const y =
      level && !stack
        ? ref.top - 6
        : ref.bottom + gap + box.offsetHeight <= innerHeight - edge
          ? ref.bottom + gap
          : ref.top - box.offsetHeight - gap
    box.style.left = x + 'px'
    box.style.top = Math.max(edge, Math.min(y, innerHeight - edge - box.offsetHeight)) + 'px'
    box.onpointerenter = () => clearTimeout(timer)
    box.onpointerleave = (e) => {
      if (stack || e.pointerType !== 'mouse') return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (panels.length > 1) back(1)
      }, 350)
    }
    box.onscroll = () => {
      if (!stack && panels.length > level + 1) trim(level + 1)
    }
    box.onkeydown = (e) => {
      if (e.isComposing) return
      const keys = ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']
      if (!keys.includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      clearTimeout(timer)
      if (e.key === 'Escape') {
        close()
        view.focus()
        return
      }
      if (e.key === 'ArrowLeft') return back(level)
      const buttons = [...box.querySelectorAll('button')]
      const index = buttons.indexOf(document.activeElement)
      if (e.key === 'ArrowRight') {
        if (buttons[index]?.hasAttribute('aria-haspopup')) buttons[index].click()
        return
      }
      trim(level + 1)
      const delta = e.key === 'ArrowUp' || e.shiftKey ? -1 : 1
      buttons[(index + delta + buttons.length) % buttons.length].focus()
    }
  }
  for (const line of highlight) line.classList.add('picked-block')
  anchor.setAttribute('aria-expanded', 'true')
  overlays.set(view, close)
  view.dom.parentElement.append(host)
  if (host.showPopover) {
    host.popover = 'manual'
    host.showPopover()
  }
  show(items, '内容块操作')
  panels[0].box.querySelector('button').focus({ preventScroll: true })
  listen(document, 'pointerdown', (e) => {
    if (!host.contains(e.target)) close()
  })
  listen(window, 'resize', close)
  listen(view.scrollDOM, 'scroll', () => {
    // A queued scroll event may arrive after a tap has opened the menu.
    const now = anchor.getBoundingClientRect()
    if (!anchor.isConnected || Math.abs(bounds.top - now.top) > 2 || Math.abs(bounds.left - now.left) > 2)
      close()
  })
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
