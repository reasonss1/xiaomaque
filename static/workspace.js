// The toggles sit between flex items so their positions follow the actual panes.
export function installWorkspace({ $, editor, reader, leave }) {
  const shell = $('#shell')
  const workspace = $('#workspace')
  const phone = matchMedia('(max-width:760px)')
  const search = $('#search')
  for (const [id, title] of [
    ['sidebar', '知识库栏'],
    ['notes', '笔记目录栏'],
  ]) {
    const pane = $('#' + id)
    const edge = document.createElement('div')
    edge.className = 'pane-edge edge-' + id
    const button = document.createElement('button')
    button.type = 'button'
    button.id = 'toggle-' + id
    button.setAttribute('aria-controls', id)
    edge.append(button)
    pane.after(edge)
    const key = 'xiaomaque-pane-' + id
    const attr = 'data-folded-' + id
    function show(open) {
      shell.toggleAttribute(attr, !open)
      button.title = (open ? '收起' : '展开') + title
      button.setAttribute('aria-label', button.title)
      button.setAttribute('aria-expanded', String(open))
    }
    let expanded = true
    try {
      expanded = localStorage.getItem(key) !== 'closed'
    } catch {}
    show(expanded)
    button.onclick = () => {
      const open = shell.hasAttribute(attr)
      show(open)
      try {
        localStorage.setItem(key, open ? 'open' : 'closed')
      } catch {}
    }
  }

  function mount(automatic) {
    const searching = document.activeElement === search
    shell.classList.add('reading')
    reader.before(editor)
    workspace.toggleAttribute('data-writing', true)
    editor.classList.add('direct-edit')
    editor.toggleAttribute('data-automatic', automatic)
    const back = document.createElement('button')
    back.type = 'button'
    back.id = 'editorBack'
    back.textContent = '‹ 列表'
    back.onclick = () => {
      if (leave()) shell.classList.remove('reading')
    }
    editor.querySelector('.writeTitle').prepend(back)
    const read = $('#cancelNote')
    read.textContent = '阅读'
    read.title = '退出编辑，查看原文、整理和版本历史'
    editor.show()
    if (searching) search.focus({ preventScroll: true })
  }

  function unmount() {
    if (!editor.classList.contains('direct-edit')) return
    editor.classList.remove('direct-edit')
    editor.removeAttribute('data-automatic')
    workspace.removeAttribute('data-writing')
    document.body.append(editor)
  }
  function visible() {
    return !phone.matches || shell.classList.contains('reading')
  }
  function focus() {
    return !phone.matches && document.activeElement !== search && !document.querySelector('dialog:modal')
  }
  return { mount, unmount, visible, focus }
}
