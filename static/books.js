// The server keeps the import order as a stable tie-breaker.
export function ordered(books) {
  return [...books].sort((a, b) => b.pinned - a.pinned || b.visits - a.visits)
}

export function libraryNav({ overview, filter, row, icon, esc }) {
  const control = (action, symbol, label) =>
    `<button data-library="${action}" title="${esc(label)}" aria-label="${esc(label)}">${icon(symbol)}</button>`
  return (
    `<div class="book-heading"><h4 title="置顶优先，其余按打开次数排列">知识库</h4>
    ${control('trash', 'trash', '知识库回收站')}
    ${control('new', 'plus', '新建知识库')}</div>` +
    (ordered(overview.books)
      .map(
        ({ book, n, pinned, scope, visits }) =>
          `<div class="book-item" data-scope="${scope}">
       ${row(pinned ? 'pin' : filter.book === book ? 'folder-open' : 'folder', book, n, { book })}
       <button class="book-more" data-library="menu" title="管理知识库" aria-label="管理${esc(book)}" aria-expanded="false">${icon('ellipsis')}</button>
       <div class="book-actions" hidden>
         <small>打开 ${visits} 次</small>
         <button data-library="pin">${icon('pin')}${pinned ? '取消置顶' : '置顶'}</button>
         <button data-library="delete">${icon('trash')}删除</button>
       </div></div>`
      )
      .join('') || '<p>点击 + 新建，或导入已有笔记</p>')
  )
}

export function bookDialog({ name, item, note, overview, panel, api, esc, icon, date, done, onError }) {
  const $ = (selector) => panel.querySelector(selector)
  const primary = (text) => `<button type="submit" class="primary full">${text}</button>`
  const access = (b) =>
    b.clients
      ? `移动后，目标库已授权的 ${b.clients} 个 AI 密钥可访问这篇笔记。`
      : '移动后，现有 AI 密钥都无法访问这篇笔记。'
  const submit = (path, payload) => {
    $('form').onsubmit = async (event) => {
      event.preventDefault()
      const button = event.currentTarget.querySelector('[type="submit"]')
      button.disabled = true
      try {
        const result = await api(path, payload())
        await done(name, result)
      } catch (error) {
        onError(error)
        button.disabled = false
      }
    }
  }
  if (name === 'new') {
    panel.innerHTML = `<form>
      <label>知识库名称<input required id="libraryName" maxlength="120" placeholder="例如，工程资料" autofocus></label>
      <small>新库仅自己可见。如需提供给 AI，请到「设置 → AI 接入」授权。</small>
      ${primary('创建知识库')}</form>`
    submit('books', () => ({ name: $('#libraryName').value }))
    return
  }
  if (name === 'delete') {
    panel.innerHTML = `<form class="book-form">
      <h3>${esc(item.book)}</h3>
      <p>整个知识库和其中的 ${item.n} 篇笔记将移入回收站。图片、附件和版本历史会保留，AI 将无法访问此库。</p>
      <label>输入库名「${esc(item.book)}」确认删除<input id="confirmBook" autocomplete="off" required autofocus></label>
      <button type="submit" class="primary full trash-submit" disabled>移入回收站</button></form>`
    $('#confirmBook').oninput = (e) => {
      $('.trash-submit').disabled = e.target.value !== item.book
    }
    submit('books/trash', () => ({ book: item.book, count: item.n, confirm: $('#confirmBook').value }))
    return
  }
  if (name === 'trash') {
    panel.innerHTML = overview.trash.length
      ? `<div class="book-form"><p>恢复后，原来仍有效的 AI 授权会重新生效。</p>` +
        overview.trash
          .map(
            (b, index) => `<div class="trash-entry">
        <div><b>${esc(b.book)}</b><small>${date(b.trashed)} · ${b.n} 篇笔记 · ${b.clients} 个有效密钥</small></div>
        <button class="outline" data-restore="${index}">${icon('rotate-ccw')}恢复</button></div>`
          )
          .join('') +
        '</div>'
      : '<p class="empty">回收站里没有知识库</p>'
    for (const button of panel.querySelectorAll('[data-restore]'))
      button.onclick = async () => {
        const { book, trashed, access } = overview.trash[+button.dataset.restore]
        button.disabled = true
        try {
          await done('restore', await api('books/restore', { book, trashed, access }))
        } catch (error) {
          onError(error)
          button.disabled = false
        }
      }
    return
  }
  const books = ordered(overview.books)
  panel.innerHTML = `<form class="book-form">
    <h3>${esc(note.title)}</h3>
    <small>当前位置　${esc([note.book, note.folder].filter(Boolean).join(' / '))}</small>
    <label>目标知识库<select id="moveBook" required autofocus>
       <option value="">选择知识库</option>
       ${books.map((b, i) => `<option value="${i}">${esc(b.book)}${b.book === note.book ? '（当前）' : ''}</option>`).join('')}
    </select></label>
    <label>目标目录<input id="moveFolder" maxlength="2048" list="folderChoices" placeholder="留空放到根目录" value="${esc(note.folder)}"></label>
    <datalist id="folderChoices"></datalist>
    <small>可选择已有目录或输入新目录，用 / 分隔层级。只移动这篇笔记，子笔记留在原处。</small>
    <div id="movePreview" aria-live="polite" hidden></div>
    ${primary('确认移动')}</form>`
  const target = () => books[$('#moveBook').value]
  function preview() {
    const b = target(),
      folder = $('#moveFolder').value.trim()
    const box = $('#movePreview')
    box.hidden = !b
    $('button[type="submit"]').disabled = !b || (b.book === note.book && folder === note.folder)
    if (b)
      box.innerHTML =
        `<b>${esc([b.book, folder, note.title].filter(Boolean).join(' → '))}</b>` +
        (b.book !== note.book ? `<small>${access(b)}</small>` : '')
  }
  $('#moveBook').onchange = async () => {
    $('#moveFolder').value = target()?.book === note.book ? note.folder : ''
    preview()
    const b = target()
    const list = $('#folderChoices')
    list.replaceChildren()
    if (!b) return
    try {
      const { rows } = await api('tree?' + new URLSearchParams({ book: b.book }))
      if (!list.isConnected || b !== target()) return
      const paths = new Set()
      for (const { folder } of rows)
        if (folder) {
          const parts = folder.split(' / ')
          for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join(' / '))
        }
      list.innerHTML = Array.from(paths)
        .sort()
        .map((v) => `<option value="${esc(v)}"></option>`)
        .join('')
    } catch (e) {
      if (list.isConnected) onError(e)
    }
  }
  $('#moveFolder').oninput = preview
  preview()
  submit('notes/' + note.id + '/move', () => ({
    book: target().book,
    access: target().access,
    folder: $('#moveFolder').value,
    version: note.version,
    arrangement: note.arrangement,
  }))
}
