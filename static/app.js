import { installThemes, showThemes } from './themes.js'
import { libraryNav, bookDialog } from './books.js'
import { createWriting } from './writing.js'
import { settingsTabs, showMcp } from './mcp.js'
const $ = (s) => document.querySelector(s)
const icon = (id) => `<svg aria-hidden="true"><use href="icons.svg#${id}"></use></svg>`
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const date = (v, t = false) =>
  v
    ? new Date(v).toLocaleString(
        'zh-CN',
        t ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' }
      )
    : ''
const mobile = () => matchMedia('(max-width:760px)').matches
const shell = $('#shell'),
  dialog = $('#modal'),
  panel = $('#panel'),
  reader = $('#reader'),
  list = $('#notes'),
  search = $('#search')
let overview,
  filter = {},
  title = '全部笔记',
  page = 0,
  selected = null,
  active = '',
  timer,
  noticeTimer,
  queryTimer,
  listVer = 0,
  readVer = 0
document.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = icon(i.dataset.icon)))
installThemes(icon)
const writing = createWriting({
  $,
  reader,
  api,
  icon,
  esc,
  toast,
  date,
  onError,
  afterSave: async (id) => {
    clearTimeout(queryTimer)
    search.value = previousQuery = ''
    page = 0
    await refresh()
    if (!overview) return
    if (!treeData && filter.book) asList = false
    await loadList(id)
    if (selected?.id !== id) await read(id, true)
    else shell.classList.add('reading')
  },
})
function toast(msg) {
  clearTimeout(noticeTimer)
  $('#toast').textContent = msg
  $('#toast').hidden = false
  noticeTimer = setTimeout(() => ($('#toast').hidden = true), 3800)
}
function lock() {
  writing.lock()
  resetTree()
  clearQueue()
  clearTimeout(timer)
  clearTimeout(queryTimer)
  listVer++
  readVer++
  selected = null
  overview = null
  filter = {}
  page = 0
  title = '全部笔记'
  dialog.close()
  panel.replaceChildren()
  active = ''
  search.value = previousQuery = ''
  list.replaceChildren()
  reader.replaceChildren()
  $('#nav').replaceChildren()
  $('#running').replaceChildren()
  $('#crumb').textContent = title
  $('#login').hidden = false
  shell.hidden = true
  shell.className = ''
  $('#pass').type = 'password'
  $('#auth').reset()
  $('#see').title = '查看输入的密码'
  $('#see').innerHTML = icon('eye')
  if (location.hash && !/^#doc=[1-9]\d{0,15}$/.test(location.hash))
    history.replaceState(null, '', location.pathname)
}
async function api(route, data) {
  const opts = { headers: { 'X-Library': '1' } }
  if (data !== undefined) {
    opts.method = 'POST'
    if (data instanceof FormData) opts.body = data
    else {
      opts.headers['Content-Type'] = 'application/json'
      opts.body = JSON.stringify(data)
    }
  }
  const r = await fetch('api/' + route, opts)
  const result = await r.json().catch(() => ({
    error:
      r.status === 413
        ? '上传大小超出限制，请分几次选择文件。'
        : '暂时无法连接笔记库，请检查服务是否已启动。',
  }))
  if (r.status === 401 && route !== 'login') {
    lock()
    throw new Error('')
  }
  if (!r.ok || result.error) throw new Error(result.error)
  return result
}
function onError(e) {
  if (!e.message) return
  if (dialog.open) $('#error').textContent = e.message
  else if (!$('#login').hidden) $('#loginError').textContent = e.message
  else toast(e.message)
}
$('#see').onclick = () => {
  const show = $('#pass').type === 'password'
  $('#pass').type = show ? 'text' : 'password'
  $('#see').title = show ? '遮住密码' : '查看输入的密码'
  $('#see').innerHTML = icon(show ? 'eye-off' : 'eye')
}
$('#auth').onsubmit = async (e) => {
  e.preventDefault()
  $('#loginError').textContent = ''
  e.submitter.disabled = true
  try {
    await api('login', { pass: $('#pass').value })
    $('#auth').reset()
    await refresh(true)
    linkedNote()
  } catch (e) {
    onError(e)
  } finally {
    e.submitter.disabled = false
  }
}
$('#logout').onclick = async () => {
  if (!writing.leave()) return
  try {
    await api('logout', {})
    lock()
  } catch (e) {
    onError(e)
  }
}
$('#menu').onclick = () => shell.classList.add('menu')
$('#shade').onclick = () => shell.classList.remove('menu')
addEventListener('keydown', (e) => {
  if (
    document.querySelector('dialog:modal') ||
    shell.hidden ||
    e.defaultPrevented ||
    e.target.closest('#composer')
  )
    return
  if (e.key === 'Escape' && $('#nav .book-more[aria-expanded=true]')) {
    hideBookMenu()
    return
  }
  if (e.key === 'Escape' && $('#levelMenu:not([hidden])')) {
    toggleLevels(false)
    $('#levels').focus({ preventScroll: true })
    return
  }
  if (e.key === 'Escape') shell.classList.remove('menu', 'reading')
  if (e.key === '/' && e.target !== search) {
    e.preventDefault()
    search.focus()
  }
})
let previousQuery = ''
search.oninput = () => {
  if (!writing.leave()) {
    search.value = previousQuery
    return
  }
  previousQuery = search.value
  clearTimeout(queryTimer)
  shell.classList.remove('reading')
  queryTimer = setTimeout(() => {
    page = 0
    loadList(selected?.id).catch(onError)
  }, 180)
}
function projectCatalog() {
  const entries = new Map(overview.projects.map((p) => [p.id, { ...p, n: 0 }]))
  for (const { project: id, n, name } of overview.linked) {
    const existing = entries.get(id)
    if (existing) existing.n = n
    else entries.set(id, { id, name: name || id, n })
  }
  return [...entries.values()]
}
const projectName = (id) =>
  overview?.projects.find((p) => p.id === id)?.name ||
  overview?.linked.find((p) => p.project === id)?.name ||
  id ||
  ''
function showFilter(f, label, { wanted, countVisit } = {}) {
  if (!writing.leave()) return
  saveView()
  clearTimeout(queryTimer)
  asList = false
  shell.classList.remove('menu', 'reading')
  filter = f
  title = label
  page = 0
  search.value = previousQuery = ''
  $('#crumb').textContent = title
  rememberBook()
  nav()
  if (countVisit && f.book) visit(f.book)
  return loadList(wanted).catch(onError)
}
async function visit(book) {
  // Count explicit user navigation only. Refresh, restored tabs and list previews are passive.
  try {
    const { visits } = await api('books/visit', { book })
    const item = overview?.books.find((b) => b.book === book)
    if (item && visits > item.visits) {
      item.visits = visits
      nav()
    }
  } catch (e) {
    onError(e)
  }
}
function hideBookMenu() {
  const button = $('#nav .book-more[aria-expanded=true]')
  if (button) {
    button.setAttribute('aria-expanded', 'false')
    button.nextElementSibling.hidden = true
  }
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.book-item')) hideBookMenu()
})
async function bookAction(button) {
  const action = button.dataset.library
  const scope = button.closest('.book-item')?.dataset.scope
  const item = overview.books.find((b) => b.scope === scope)
  const opened = button.getAttribute('aria-expanded') === 'true'
  hideBookMenu()
  if (action === 'menu') {
    button.setAttribute('aria-expanded', String(!opened))
    button.nextElementSibling.hidden = opened
    if (!opened) button.nextElementSibling.scrollIntoView({ block: 'nearest' })
    return
  }
  if (action === 'pin') {
    const pinned = !item.pinned
    await api('books/pin', { book: item.book, pinned })
    const current = overview?.books.find((b) => b.scope === scope)
    if (!current) return
    current.pinned = +pinned
    nav()
    $('#nav .book-item[data-scope="' + scope + '"]')?.scrollIntoView({ block: 'nearest' })
    toast(pinned ? '已置顶「' + item.book + '」' : '已取消置顶')
    return
  }
  openModal(action, item)
}
async function afterBookAction(name, result) {
  dialog.close()
  if (!overview) return
  clearTimeout(queryTimer)
  const next = await api('overview')
  if (!overview) return
  overview = next
  if (name === 'delete') {
    if (filter.book && !overview.books.some((b) => b.book === filter.book)) await showFilter({}, '全部笔记')
    else {
      nav()
      await loadList(selected?.id)
    }
    toast('已移入知识库回收站')
  } else {
    await showFilter({ book: result.book }, result.book, { wanted: result.id })
    if (name === 'move' && selected?.id === result.id) {
      shell.classList.add('reading')
      writing.activate(selected)
    }
    toast(
      name === 'move'
        ? '已移动到「' + result.book + '」'
        : name === 'restore'
          ? '知识库已恢复'
          : '知识库已创建'
    )
  }
}
const projectGuide = '打开要添加的笔记，在「整理」里选中项目并保存。'
function nav() {
  const o = overview,
    items = []
  const lastScroll = $('#nav').scrollTop
  const row = (i, label, n, f = {}) => {
    const index = items.push({ label, f }) - 1
    return `<button class="${f.book ? 'book-row ' : ''}${JSON.stringify(f) === JSON.stringify(filter) ? 'active' : ''}" data-idx="${index}" title="${esc(label)}">${icon(i)}<span>${esc(label)}</span><small>${n}</small></button>`
  }
  $('#nav').innerHTML =
    row('notebook-text', '全部笔记', o.total) +
    row('bookmark', '待整理', o.flagged, { mode: 'flag' }) +
    row('circle-alert', '需核对', o.attention, { mode: 'attention' }) +
    row('square-pen', '语雀小记', o.short, { mode: 'short' }) +
    `<button data-open="projects" aria-haspopup="dialog" class="${filter.project ? 'active' : ''}">${icon('link-2')}<span>全部项目</span><small>${projectCatalog().length} ${icon('chevron-right')}</small></button>` +
    libraryNav({ overview: o, filter, row, icon, esc }) +
    (o.linked.length
      ? '<h4>已关联项目</h4>' +
        o.linked.map(({ project, n }) => row('link-2', projectName(project), n, { project })).join('')
      : '')
  $('#nav').scrollTop = lastScroll
  $('#nav').onclick = (e) => {
    const button = e.target.closest('[data-library]')
    if (button) return bookAction(button).catch(onError)
    const i = e.target.closest('[data-idx]')?.dataset.idx
    if (i === undefined) return
    const { f, label } = items[i]
    showFilter(f, label, { countVisit: true })
  }
}
async function refresh(reload = false) {
  clearTimeout(timer)
  if (writing.busy()) {
    timer = setTimeout(() => refresh().catch(onError), 30000)
    return
  }
  const prior = overview
  try {
    overview = await api('overview')
    if (!prior) restoreBook()
    if (filter.book && !overview.books.some((b) => b.book === filter.book)) {
      filter = {}
      title = '全部笔记'
      $('#crumb').textContent = title
      rememberBook()
      reload = true
    }
    $('#login').hidden = true
    shell.hidden = false
    nav()
    const job = overview.history[0],
      r = $('#running')
    r.hidden = !overview.running
    if (overview.running)
      r.innerHTML =
        icon('refresh-cw') +
        `<span>${esc(job.status)} · 已处理 ${job.added + job.updated + job.skipped + job.failed} 项</span> 查看进度`
    if (active === 'history' && dialog.open) showHistory()
    if (
      reload ||
      (prior?.running && !overview.running) ||
      prior?.total !== overview.total ||
      prior?.mcpRevision !== overview.mcpRevision ||
      prior?.bookRevision !== overview.bookRevision ||
      (!overview.running && prior?.history[0]?.id !== job?.id)
    )
      await loadList(selected?.id)
    if (prior?.running && !overview.running && !dialog.open) toast(job.status)
  } finally {
    clearTimeout(timer)
    if (overview && !zipQueue)
      timer = setTimeout(() => refresh().catch(onError), overview.running ? 1800 : 60000)
  }
}
async function loadList(wanted, depth) {
  if (!writing.leave()) return
  saveView()
  const current = ++listVer
  readVer++
  const none = !overview.total && !Object.keys(filter).length && !search.value
  $('#welcome').hidden = !none
  list.hidden = reader.hidden = none
  if (none) {
    writing.clear()
    selected = null
    return
  }
  if (filter.book && !asList && !search.value.trim()) return bookTree(current, wanted, depth)
  treeData = null
  const data = await api('notes?' + new URLSearchParams({ ...filter, page, q: search.value.trim() }))
  if (current !== listVer) return
  const { rows, total } = data
  if (!rows.length && total && page > 0) {
    page--
    return loadList()
  }
  if (!total && filter.project && !search.value.trim()) {
    writing.clear()
    selected = null
    shell.classList.remove('reading')
    list.innerHTML = `<div class="cards"><div class="empty project-empty"><b>${esc(title)}</b>
   <p>这个项目里还没有笔记</p><p>${projectGuide}</p>
   <button class="outline" data-all-notes>查看全部笔记</button></div></div>`
    reader.innerHTML = `<div class="empty">${icon('link-2')}<p>先从笔记列表中选择要加入项目的文章。</p></div>`
    return
  }
  const priorScroll = list.querySelector('.cards')?.scrollTop || 0
  list.innerHTML = `<div class="count"><b>${search.value ? '搜索结果' : '笔记列表'} · ${total}</b><div class="list-actions">${filter.book ? '<button data-mode="tree">' + icon('folder') + ' 目录</button>' : ''}${locator()}</div></div>
 <div class="cards">${
   rows
     .map(
       (d) => `<button data-id="${d.id}" class="card">
 <strong>${d.flag ? icon('bookmark') : ''}${d.attention ? icon('circle-alert') : ''}${esc(d.title)}</strong>
 <span>${esc(d.summary || '打开笔记查看内容')}</span><small><b>${esc(d.book)}</b>${date(d.modified)}</small></button>`
     )
     .join('') || '<div class="empty">没有找到符合条件的笔记</div>'
 }</div>
 ${total > 60 ? `<div class="pages"><button data-page="-1" ${!page ? 'disabled' : ''}>上一页</button> ${page + 1} / ${Math.ceil(total / 60)} <button data-page="1" ${page + 1 >= Math.ceil(total / 60) ? 'disabled' : ''}>下一页</button></div>` : ''}`
  const keep = rows.some((d) => d.id === wanted)
  if (keep) list.querySelector('.cards').scrollTop = priorScroll
  if (rows.length) await read(keep ? wanted : rows[0].id, false, keep)
  else {
    if (search.value.trim() && selected && overview.books.some((b) => b.book === selected.book)) return
    writing.clear()
    selected = null
    shell.classList.remove('reading')
    reader.innerHTML = `<div class="empty">${icon('book-open')}<p>${overview.total ? '试试更短的关键词，或回到「全部笔记」再找一次。' : '选择一个文件导入，就可以在这里阅读了。'}</p></div>`
  }
}
list.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.moveId) return moveArticle(+b.dataset.moveId, b)
  if (b.dataset.exportId) return writing.exportNote(+b.dataset.exportId)
  if (b.hasAttribute('data-locate')) return selected && (!mobile() || writing.leave()) && locate(selected)
  if (b.id === 'levels') return toggleLevels($('#levelMenu').hidden)
  if (b.dataset.fold && treeData) {
    toggleLevels(false)
    const level = Number(b.dataset.fold)
    treeData.folders.forEach((_, i) => unfold(i, b.dataset.fold === 'open' || treeData.depths[i] < level))
    saveView()
    return
  }
  if (b.dataset.mode) {
    if (!writing.leave()) return
    clearTimeout(queryTimer)
    search.value = previousQuery = ''
    page = 0
    asList = b.dataset.mode === 'list'
    return loadList(selected?.id).catch(onError)
  }
  if (b.hasAttribute('data-branch'))
    return unfold(+b.dataset.branch, b.getAttribute('aria-expanded') !== 'true')
  if (b.hasAttribute('data-all-notes')) return showFilter({}, '全部笔记')
  if (b.dataset.id) {
    const id = Number(b.dataset.id)
    read(id)
      .then(() => {
        if (selected?.id === id) visit(selected.book)
      })
      .catch(onError)
  }
  if (b.dataset.page) {
    if (!writing.leave()) return
    page += Number(b.dataset.page)
    loadList().catch(onError)
  }
}
function markSelection(id) {
  for (const card of list.querySelectorAll('[data-id]')) {
    const isCurrent = +card.dataset.id === id
    card.classList.toggle('chosen', isCurrent)
    if (isCurrent) card.setAttribute('aria-current', 'true')
    else card.removeAttribute('aria-current')
  }
}
async function read(id, open = true, keep = false, fromLink = false) {
  if (!fromLink && selected?.id === Number(id) && open && reader.querySelector('article')) {
    readVer++
    markSelection(selected.id)
    shell.classList.add('reading')
    writing.activate(selected)
    return
  }
  if (!writing.leave()) return
  const v = ++readVer
  const d = await api('notes/' + encodeURIComponent(id))
  if (v !== readVer || !overview) return
  if (!writing.leave()) return
  selected = d
  if (fromLink) visit(d.book)
  markSelection(d.id)
  if (open) shell.classList.add('reading')
  const scroll = keep ? reader.scrollTop : 0
  reader.innerHTML = `<div class="tools"><button class="back" title="返回笔记列表" id="back">${icon('arrow-left')} 列表</button><span class="mobile-locate">${locator()}</span>
 <button title="${d.flag ? '移出待整理' : '加入待整理'}" aria-label="${d.flag ? '移出待整理' : '加入待整理'}" id="flag" class="${d.flag ? 'marked' : ''}">${icon('bookmark')}</button>
 <button data-open="move" title="移动到其他知识库或目录" aria-label="移动笔记">${icon('move')}<span>移动</span></button>
 <button data-open="edit" title="添加备注或关联项目">${icon('tags')}<span>整理</span></button>
 ${d.source ? '<button id="source" title="查看原始 Markdown 文本" aria-label="查看源码">' + icon('file-text') + '</button>' : ''}
 ${writing.controls(d)}</div>
 <article><nav class="folder crumbs" aria-label="所在目录">${icon('folder')}${breadcrumb(d)}</nav>
 <h1>${esc(d.title)}</h1>
 <div class="meta">${d.mcpEdition ? 'AI 修订 · ' : d.edition ? '手动版本 · ' : ''}${esc(d.origin === 'MCP 新建' ? 'AI 新建' : d.origin)} · ${esc(d.kind)} · ${date(d.modified, true)}
 ${/^https:\/\/www\.yuque\.com\//.test(d.url) ? `<a href="${esc(d.url)}" target="_blank" rel="noreferrer noopener">在语雀查看 ${icon('arrow-up-right')}</a>` : ''}</div>
 ${d.tags ? '<p class="tags">' + icon('tags') + esc(d.tags) + '</p>' : ''}
 ${d.attention ? '<div class="warn">' + icon('circle-alert') + esc(d.attention) + '</div>' : ''}
 ${d.project || d.memo ? `<div class="memo"><b>${esc(projectName(d.project) || '整理备注')}</b>${d.memo ? '<p>' + esc(d.memo) + '</p>' : ''}</div>` : ''}
 <div class="prose"></div><pre class="raw" hidden></pre></article>`
  reader.querySelector('.prose').innerHTML = d.body
  const first = reader.querySelector('.prose > h1:first-child')
  if (first?.textContent.trim() === d.title) first.hidden = true
  reader.querySelector('.crumbs').onclick = (e) => {
    const b = e.target.closest('[data-depth]')
    if (b) locate(d, +b.dataset.depth)
  }
  if (treeData) $('#back').innerHTML = icon('arrow-left') + ' 目录'
  $('#back').onclick = () => shell.classList.remove('reading')
  reader.querySelector('[data-locate]').onclick = () => locate(d)
  $('#flag').onclick = (e) => {
    e.currentTarget.disabled = true
    update(d, !d.flag, d.project, d.memo)
      .catch(onError)
      .finally(() => {
        if ($('#flag')) $('#flag').disabled = false
      })
  }
  if ($('#source'))
    $('#source').onclick = () => {
      const raw = reader.querySelector('.raw')
      raw.hidden = !raw.hidden
      raw.textContent = raw.hidden ? '' : d.source
      reader.querySelector('.prose').hidden = !raw.hidden
      $('#source').innerHTML = icon(raw.hidden ? 'file-text' : 'book-open')
      $('#source').title = raw.hidden ? '查看原始 Markdown 文本' : '切回阅读视图'
      $('#source').setAttribute('aria-label', $('#source').title)
      $('#source').classList.toggle('marked', !raw.hidden)
    }
  // Don't open an automatic editor while resolving a private link after login.
  writing.attach(d, fromLink || /^#doc=[1-9]\d{0,15}$/.test(location.hash))
  reader.scrollTop = scroll
  saveView()
}
async function update(d, flag, project, memo) {
  await api('notes/' + d.id, { flag, project, memo })
  if (dialog.open) dialog.close()
  await refresh(true)
  toast(flag ? '已放入「待整理」' : '已保存这篇笔记的整理结果')
}
function linkedNote() {
  // Keep a private document link through the initial login challenge.
  const doc = /^#doc=([1-9]\d{0,15})$/.exec(location.hash)
  if (doc && overview && Number.isSafeInteger(Number(doc[1]))) {
    if (writing.busy()) return toast('请先结束当前编辑，再打开链接。')
    history.replaceState(null, '', location.pathname)
    read(Number(doc[1]), true, false, true).catch(onError)
    return
  }
  if (!location.hash.startsWith('#external=')) return
  const target = decodeURIComponent(location.hash.slice(10))
  history.replaceState(null, '', location.pathname)
  if (/^file:[a-f0-9]{64}$/.test(target) && overview) read(target).catch(onError)
}
addEventListener('hashchange', linkedNote)
document.addEventListener('click', (e) => {
  const name = e.target.closest('[data-open]')?.dataset.open
  if (name) {
    shell.classList.remove('menu')
    openModal(name)
  }
})
$('#close').onclick = () => dialog.close()
dialog.onclose = () => {
  if (!dialog.open) {
    active = ''
    panel.replaceChildren()
  }
}
const checkbox = (id, label, checked = false) =>
  `<label class="tick"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>${label}</label>`
const fetchOption = (c) =>
  checkbox('fetchFiles', '从语雀下载文中引用的图片和附件', c) +
  '<small>开启后，服务器会访问语雀的资源网站。缺少图片的笔记会列在「需核对」中。</small>'
const primary = (label) => `<button class="primary full" type="submit">${label}</button>`
async function moveArticle(id, row) {
  if (writing.busy()) return toast('请先保存当前笔记，再移动文章。')
  try {
    const note = await api('notes/' + id)
    if (row.isConnected && overview && !dialog.open) openModal('move', note)
  } catch (e) {
    onError(e)
  }
}
function openModal(name, item) {
  const libraryTitles = { new: '新建知识库', delete: '删除知识库', trash: '知识库回收站', move: '移动笔记' }
  if (Object.hasOwn(libraryTitles, name) && writing.busy()) return toast('请先保存当前笔记，再管理知识库。')
  const d = name === 'move' && item ? item : selected,
    c = overview?.connection
  active = name
  dialog.classList.toggle('appearance-open', name === 'appearance')
  dialog.classList.toggle('mcp-open', name === 'mcp')
  $('#modalTitle').textContent = {
    ...libraryTitles,
    import: '导入笔记',
    projects: '全部项目',
    sync: '语雀同步',
    account: '设置',
    appearance: overview ? '设置' : '外观',
    mcp: '设置',
    edit: '整理笔记',
    history: '导入记录',
  }[name]
  $('#error').textContent = ''
  if (Object.hasOwn(libraryTitles, name)) {
    bookDialog({ name, item, note: d, overview, panel, api, esc, icon, date, done: afterBookAction, onError })
    dialog.showModal()
    dialog.scrollTop = 0
    return
  }
  if (name === 'appearance') {
    showThemes(panel, icon, overview ? settingsTabs('appearance') : '')
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
    return
  }
  if (name === 'mcp') {
    if (!dialog.open) dialog.showModal()
    showMcp({ panel, dialog, esc, api, icon, date, overview })
    return
  }
  if (name === 'projects') {
    const projects = projectCatalog()
    panel.innerHTML = `<div class="memo">${projectGuide} 同一项目可以收录不同知识库的文章。</div>
   <div class="project-list">${
     projects
       .map(
         (p, i) => `<button data-project-index="${i}" aria-pressed="${filter.project === p.id}">
    <span>${esc(p.name)}</span><small class="${p.n ? 'linked' : ''}">${p.n ? esc(p.n) + ' 篇笔记' : '未关联'}</small>${icon('chevron-right')}</button>`
       )
       .join('') || '<p>项目列表为空。在配置目录的 projects.json 里填入项目名称和编号，再重启小麻雀。</p>'
   }</div>`
    panel.querySelector('.project-list').onclick = (e) => {
      const button = e.target.closest('[data-project-index]')
      if (!button) return
      const p = projects[button.dataset.projectIndex]
      dialog.close()
      showFilter({ project: p.id }, p.name)
    }
  }
  if (name === 'history') showHistory()
  if (name === 'import') {
    panel.innerHTML = `<form><div class="memo">笔记和图片会保存到你的笔记库。导入不会公开分享文件。</div>
  <label id="drop">${icon('folder-up')}<b id="picked">选择要导入的文件，也可以直接拖入</b>
  <small>语雀 .lakebook、ZIP、Markdown、HTML、TXT、DOCX、PDF</small>
  <input type="file" name="files" id="files" multiple required></label>
  <small>一次最多选 100 个文件，合计小于 1 GB，单个不超过 512 MiB。多个 ZIP 会按文件名排序导入。</small>
  <p id="indexHint" class="hint">只想更新已有笔记的目录？单独上传 Yuque-Tree.json 即可，正文和备注会保留。</p>
  <div id="docOptions">
  <label>归入知识库（可选）<input id="book" maxlength="120" placeholder="不填则从文件中识别名称"></label>
  <p class="hint">导入 Yuque Exporter 的文件时，请把 yuque_export 和其中的 .assets 一起打包，上方名称留空。没有文档 ID 时，重新导入要沿用原来的库名和路径。</p>
  ${fetchOption(false)}</div>${primary('开始导入')}</form>
  <button class="link" data-open="sync">用访问令牌同步语雀笔记 ${icon('chevron-right')}</button>`
    const files = $('#files')
    files.onchange = () => {
      const entries = [...files.files],
        separate = multipleZips(entries)
      const index = entries.length === 1 && /\.json$/i.test(entries[0].name)
      $('#docOptions').hidden = index
      $('#indexHint').textContent = index
        ? '新目录会替换原目录。小麻雀按文档 ID 查找笔记，不改正文或整理信息。'
        : '只想更新已有笔记的目录？单独上传 Yuque-Tree.json 即可，正文和备注会保留。'
      $('#picked').textContent = separate
        ? `已选 ${entries.length} 个 ZIP，将按文件名依次上传`
        : entries.length === 1
          ? entries[0].name
          : '已选 ' + entries.length + ' 个文件'
      panel.querySelector('button[type="submit"]').textContent = index
        ? '更新目录索引'
        : separate
          ? '开始逐包导入'
          : '开始导入'
    }
    $('#drop').ondragover = (e) => e.preventDefault()
    $('#drop').ondrop = (e) => {
      e.preventDefault()
      files.files = e.dataTransfer.files
      files.onchange()
    }
  }
  if (name === 'sync')
    panel.innerHTML = `<form>
  ${
    c
      ? `<div class="memo">已连接 · ${esc(c.login)} · ${c.auto ? '每 6 小时' : '手动同步'}</div>
  <button class="outline full" type="button" id="now">${icon('refresh-cw')} 立即同步</button>`
      : ''
  }
  <p>小麻雀只从语雀读取笔记。在语雀删除文章后，本地副本仍会保留。已从文件导入的笔记可能重复。</p>
  <p class="hint">已有导出包？无需访问令牌，直接使用<button type="button" class="link" data-open="import">文件导入</button>。</p>
  <label>语雀访问令牌 <a href="https://www.yuque.com/settings/tokens" target="_blank" rel="noreferrer">去语雀设置 ${icon('arrow-up-right')}</a>
  <input type="password" id="token" autocomplete="off" maxlength="512" placeholder="${c ? '不填则继续使用原令牌' : '粘贴只读访问令牌'}" ${c ? '' : 'required'}></label>
  <small>只需开启读取权限。小麻雀会加密保存令牌，断开连接时会清除它。</small>
  ${checkbox('short', '同时读取个人小记（需小记权限）', c?.notes)}
  ${checkbox('auto', '每 6 小时自动同步一次', c?.auto)}
  ${fetchOption(c?.fetchFiles)}
  ${primary(c ? '保存并同步' : '验证并开始同步')}</form>
  ${c ? '<button class="link danger" id="disconnect">断开连接并清除令牌</button>' : ''}`
  if (name === 'account')
    panel.innerHTML =
      settingsTabs('account') +
      `<form>
 <label>原密码<input required type="password" id="old" autocomplete="current-password"></label>
 <label>新密码<input type="password" id="new" autocomplete="new-password" minlength="12" required placeholder="请使用至少 12 个字符"></label>
 <label>再次输入新密码<input type="password" id="confirm" autocomplete="new-password" required></label>
 <small>改密码后，请在其他设备重新登录。AI 客户端的密钥仍然有效，可在「AI 接入」里撤销。</small>${primary('更新密码')}</form>`
  if (name === 'edit')
    panel.innerHTML = `<form><h3>${esc(d.title)}</h3>
 ${d.arranged ? '<button type="button" id="resetLayout" class="link">恢复整理前的标题、目录和标签</button>' : ''}
 ${checkbox('queue', '加入待整理', d.flag)}
 <label>关联项目<select id="project"><option value="">暂不关联</option>${projectCatalog()
   .map((p) => `<option value="${esc(p.id)}" ${d.project === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
   .join('')}</select></label>
 <label>整理备注<textarea id="memo" rows="5" maxlength="8000" placeholder="例如，出发前再确认酒店是否能寄存行李">${esc(d.memo)}</textarea></label>
 <small>备注只在这里显示，不会随笔记导出。</small>${primary('保存整理信息')}</form>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  if (name === 'edit' && d.arranged)
    $('#resetLayout').onclick = async () => {
      if (!confirm('要用原文的标题、目录和标签替换现在的设置吗？正文、项目和备注会保留。')) return
      try {
        await api('notes/' + d.id + '/layout/reset', { arrangement: d.arrangement })
        dialog.close()
        clearTimeout(queryTimer)
        search.value = previousQuery = ''
        page = 0
        await refresh(true)
        if (selected?.id !== d.id) await read(d.id, true)
        toast('已改回原文的标题、目录和标签')
      } catch (e) {
        onError(e)
      }
    }
  const form = panel.querySelector('form')
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault()
      const btn = e.submitter,
        label = btn.textContent
      btn.disabled = true
      btn.textContent = '正在提交…'
      $('#error').textContent = ''
      try {
        if (name === 'edit')
          return await update(d, $('#queue').checked, $('#project').value, $('#memo').value)
        if (name === 'account') {
          if ($('#new').value !== $('#confirm').value) throw new Error('两次填写的密码不同，请重新输入。')
          await api('password', { old: $('#old').value, pass: $('#new').value })
          dialog.close()
          return toast('登录密码已更改')
        }
        if (name === 'import') {
          const entries = [...$('#files').files]
          if (entries.some((f) => /\.json$/i.test(f.name))) {
            if (entries.length !== 1 || entries[0].size > 2097152)
              throw new Error('请单独上传一个目录文件，大小不能超过 2 MiB。')
            const file = new FormData()
            file.append('index', entries[0])
            const result = await api('tree', file)
            resetTree()
            await refresh(true)
            if (dialog.open && active === 'import') {
              $('#modalTitle').textContent = '目录已更新'
              panel.innerHTML = `<div class="memo">匹配 ${result.books} 个知识库、${result.matched} 篇笔记。</div>
      <p>目录共 ${result.nodes} 个节点。${result.unmatched} 篇尚未匹配，后续导入后会按 ID 自动匹配。</p><small>在侧栏选择知识库即可查看新目录。</small>`
            }
            return
          }
          if (
            entries.length > 100 ||
            entries.reduce((n, f) => n + f.size, 0) > 999000000 ||
            entries.some((f) => f.size > 512 * 1024 ** 2)
          )
            throw new Error('本次选择超出限制，请减少文件数量或拆分压缩包。')
          if (multipleZips(entries)) return startQueue(entries, $('#book').value, $('#fetchFiles').checked)
          const data = new FormData(form)
          data.append('book', $('#book').value)
          data.append('fetchFiles', $('#fetchFiles').checked ? '1' : '0')
          btn.textContent = '文件上传中，请留在此页…'
          await api('upload', data)
        }
        if (name === 'sync')
          await api('connect', {
            token: $('#token').value,
            notes: $('#short').checked,
            auto: $('#auto').checked,
            fetchFiles: $('#fetchFiles').checked,
          })
        await afterStart()
      } catch (e) {
        onError(e)
      } finally {
        btn.disabled = false
        btn.textContent = label
      }
    }
  if ($('#now')) $('#now').onclick = () => api('sync', {}).then(afterStart).catch(onError)
  if ($('#disconnect'))
    $('#disconnect').onclick = async () => {
      try {
        if (!confirm('断开后会删除保存的令牌，已导入的笔记不会被删除。继续吗？')) return
        await api('disconnect', {})
        dialog.close()
        await refresh()
        toast('语雀同步已关闭，令牌已清除')
      } catch (e) {
        onError(e)
      }
    }
}
async function afterStart() {
  await refresh(true)
  if (overview) openModal('history')
}
function showHistory() {
  panel.innerHTML =
    overview.history
      .map(
        (j) => `<section class="job">
 <div><b>${esc(j.type)}</b><small>${date(j.started, true)}</small></div>
 <h3>${icon(j.running ? 'refresh-cw' : j.failed || j.attention || j.issues.length ? 'circle-alert' : 'circle-check')}${esc(j.status)}</h3>
 <p>发现 ${j.total} 项 · 新增 ${j.added} · 更新 ${j.updated} · 跳过 ${j.skipped} · 失败 ${j.failed} · 需核对 ${j.attention}</p>
 ${j.issues.length ? '<ul>' + j.issues.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : ''}
 ${j.running ? '<button class="outline" id="stop">停止任务</button>' : ''}</section>`
      )
      .join('') || '<p>首次导入后，你可以在这里查看进度和结果。</p>'
  if ($('#stop'))
    $('#stop').onclick = () =>
      api('stop', {})
        .then(() => refresh())
        .catch(onError)
}

// The tree is scoped to a single book. Paths describe folders; IDs identify notes.
const titleOrder = new Intl.Collator('zh-CN', { numeric: true })
const pathParts = (folder) => (folder ? folder.split(' / ').filter(Boolean) : [])
const treeKey = (path) => JSON.stringify(path)
let treeBook = '',
  treeOpen = new Set(),
  treeData = null,
  asList = false
// Per-tab state contains only opaque book keys, numeric positions and IDs.
// Names, paths, queries and content stay out of browser storage.
const viewKey = 'xiaomaque-tree-view-v1'
const bookScope = (book) => overview?.books.find((b) => b.book === book)?.scope
function storedView() {
  try {
    return JSON.parse(sessionStorage.getItem(viewKey)) || {}
  } catch {
    return {}
  }
}
function writeView(state) {
  try {
    sessionStorage.setItem(viewKey, JSON.stringify(state))
  } catch {}
}
const openByBook = new Map()
let saveDelay
function resetTree() {
  clearTimeout(saveDelay)
  treeBook = ''
  treeOpen = new Set()
  treeData = null
  asList = false
  openByBook.clear()
  try {
    sessionStorage.removeItem(viewKey)
  } catch {}
}
function rememberBook() {
  const state = storedView()
  state.current = bookScope(filter.book) || null
  writeView(state)
}
function restoreBook() {
  const last = storedView()
  const item = overview.books.find((b) => b.scope && b.scope === last.current)
  if (!item) return
  filter = { book: item.book }
  title = item.book
  $('#crumb').textContent = title
}
function saveView() {
  if (!treeData || !treeBook || !overview || !list.querySelector('.tree-body')) return
  const scope = bookScope(treeBook)
  if (!scope) return
  const state = storedView()
  const last = state[scope]
  const same = selected?.book === treeBook
  state[scope] = {
    id: same ? selected.id : last?.id,
    top: list.querySelector('.tree-body').scrollTop,
    y: same ? reader.scrollTop : last?.y,
    rows: treeData.locations.size,
    indexed: treeData.indexed,
    opened: treeData.folders.flatMap((v, i) => (treeOpen.has(v) ? [i] : [])),
  }
  writeView(state)
}
function scheduleSave() {
  clearTimeout(saveDelay)
  saveDelay = setTimeout(saveView, 160)
}
reader.addEventListener('scroll', scheduleSave, { passive: true })
addEventListener('pagehide', saveView)
const locator = () => `<button data-locate title="在原目录中找到这篇笔记" aria-label="在原目录中找到这篇笔记">
 <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M2 12h4m12 0h4M12 2v4m0 12v4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg></button>`
function toggleLevels(show) {
  const menu = $('#levelMenu')
  if (!menu) return
  menu.hidden = !show
  $('#levels').setAttribute('aria-expanded', String(show))
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.tree-actions')) toggleLevels(false)
})

function pathTree(rows) {
  const branch = (name, path) => ({ name, key: treeKey(path), children: new Map(), docs: [], n: 0 })
  const root = branch('', [])
  for (const doc of rows) {
    const path = []
    let at = root
    for (const part of pathParts(doc.folder)) {
      path.push(part)
      if (!at.children.has(part)) at.children.set(part, branch(part, path))
      at = at.children.get(part)
      at.n++
    }
    at.docs.push(doc)
  }
  function collect(at) {
    const byName = new Map()
    for (const doc of at.docs) {
      if (!byName.has(doc.title)) byName.set(doc.title, [])
      byName.get(doc.title).push(doc)
    }
    const entries = []
    for (const node of at.children.values()) {
      const matches = byName.get(node.name) || []
      // Never bind a folder to one of several documents sharing the same title.
      const doc = matches.length === 1 ? matches[0] : null
      if (doc) byName.delete(node.name)
      entries.push({ name: node.name, key: node.key, doc, n: node.n, children: collect(node) })
    }
    for (const docs of byName.values())
      for (const doc of docs) {
        entries.push({ name: doc.title, doc, duplicate: docs.length > 1 })
      }
    return entries.sort(
      (a, b) =>
        Number(!a.children) - Number(!b.children) ||
        titleOrder.compare(a.name, b.name) ||
        (a.doc?.id || 0) - (b.doc?.id || 0)
    )
  }
  return collect(root)
}
function indexedTree(rows, nodes) {
  const remaining = new Map(rows.map((d) => [d.id, d]))
  const byKey = new Map(),
    roots = []
  for (const { key, id, name } of nodes) {
    const doc = remaining.get(id)
    if (id && !doc) continue
    remaining.delete(id)
    byKey.set(key, { key: 'idx:' + key, name, doc, children: [] })
  }
  for (const { key, parent } of nodes) {
    const node = byKey.get(key)
    if (node) (byKey.get(parent)?.children || roots).push(node)
  }
  function count(entries) {
    const seen = new Map()
    for (const node of entries) seen.set(node.name, (seen.get(node.name) || 0) + 1)
    let n = 0
    for (const node of entries) {
      node.duplicate = seen.get(node.name) > 1
      node.n = count(node.children)
      if (node.doc && !node.children.length) delete node.children
      n += node.n + Number(!!node.doc)
    }
    return n
  }
  count(roots)
  return roots.concat(pathTree([...remaining.values()]))
}
function treeHeader(book, indexed) {
  return `<div class="tree-title" title="${esc(book)}">${esc(book)}</div>
 <div class="tree-head">
 <b title="${indexed ? '按导入的目录索引排列' : '使用导出文件夹的顺序'}">目录</b>
 <div class="tree-actions">${locator()}
 <button id="levels" title="选择展开几层目录" aria-label="目录层级" aria-controls="levelMenu" aria-expanded="false">
  <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h18M3 12h12M3 19h8"/><path d="M16 16h6l-3 4z" stroke-width="1" fill="currentColor"/></svg>
 </button>
 <div id="levelMenu" hidden>
 <button data-fold="open">展开全部</button><button data-fold="close">收起全部</button>
 <button data-fold="2">展开到第 2 级</button><button data-fold="3">展开到第 3 级</button>
 <button data-mode="list">切换到笔记列表</button></div></div></div>`
}
function treeMarkup(nodes) {
  const folders = [],
    locations = new Map(),
    depths = []
  function draw(nodes, parents) {
    return nodes
      .map(({ name, doc, key, duplicate, children }) => {
        const branch = !!children?.length,
          idx = branch ? folders.push(key) - 1 : -1
        if (branch) depths.push(parents.length + 1)
        if (doc) locations.set(doc.id, parents)
        const open = treeOpen.has(key)
        const arrow = branch ? icon('chevron-right') : ''
        const label = esc(name) + (duplicate && doc ? ' · #' + doc.id : '')
        const toggle = `data-branch="${idx}" aria-expanded="${open}"`
        const contents = doc
          ? (branch
              ? `<button class="twist" ${toggle} aria-label="${esc(name)} 的子目录">${arrow}</button>`
              : '') +
            `<button class="node-label" data-id="${doc.id}" title="${label}"><span>${label}</span></button>`
          : `<button class="node-label directory" ${branch ? toggle : 'disabled'} title="${label}">${arrow}<span>${label}</span></button>`
        const more = doc
          ? `<button class="tree-move" data-move-id="${doc.id}" aria-label="移动笔记" title="移动到其他知识库或目录">${icon('folder-up')}</button><button class="tree-more" data-export-id="${doc.id}" aria-label="导出此文档" title="下载或打印这篇笔记">${icon('ellipsis')}</button>`
          : ''
        return `<li><div class="node-row${branch ? '' : ' leaf'}">${contents}${more}</div>${branch ? `<ul data-group="${idx}" ${open ? '' : 'hidden'}>${draw(children, [...parents, idx])}</ul>` : ''}</li>`
      })
      .join('')
  }
  const html = draw(nodes, [])
  return { folders, locations, html, depths }
}
function unfold(i, open) {
  if (!treeData || !treeData.folders[i]) return
  const k = treeData.folders[i]
  if (open) treeOpen.add(k)
  else treeOpen.delete(k)
  treeData.groups[i].hidden = !open
  treeData.toggles[i].setAttribute('aria-expanded', String(open))
  scheduleSave()
}
function reveal(id, focusDepth, center = false) {
  if (!treeData || !treeData.locations.has(id)) return
  const parents = treeData.locations.get(id)
  for (const i of parents) unfold(i, true)
  const target =
    focusDepth > 0 && parents[focusDepth - 1] !== undefined
      ? treeData.toggles[parents[focusDepth - 1]].closest('.node-row').querySelector('.node-label')
      : list.querySelector(`[data-id="${id}"]`)
  if (!target) return
  const box = list.querySelector('.tree-body'),
    zone = box.getBoundingClientRect(),
    rect = target.getBoundingClientRect()
  if (focusDepth !== undefined) target.focus({ preventScroll: true })
  if (center || rect.top < zone.top || rect.bottom > zone.bottom)
    box.scrollTop += rect.top - zone.top - (zone.height - rect.height) / 2
  if (center) {
    const row = target.closest('.node-row')
    row.classList.remove('found')
    void row.offsetWidth
    row.classList.add('found')
  }
}
async function bookTree(version, wanted, depth) {
  const book = filter.book
  const { rows, nodes } = await api('tree?' + new URLSearchParams({ book }))
  if (version !== listVer) return
  const indexed = nodes.length > 0,
    scope = bookScope(book),
    memory = scope && storedView()[scope]
  const cached = openByBook.get(book)
  treeBook = book
  treeOpen = cached?.indexed === indexed ? cached.opened : new Set()
  openByBook.set(book, { indexed, opened: treeOpen })
  const notes = new Map(rows.map((d) => [d.id, d]))
  const entries = indexed ? indexedTree(rows, nodes) : pathTree(rows)
  treeData = treeMarkup(entries)
  treeData.indexed = indexed
  list.innerHTML = treeHeader(book, indexed) + `<div class="tree-body"><ul>${treeData.html}</ul></div>`
  const box = list.querySelector('.tree-body')
  treeData.groups = [...box.querySelectorAll('[data-group]')]
  treeData.toggles = [...box.querySelectorAll('[data-branch]')]
  if (!cached && memory?.indexed === indexed && memory.rows === notes.size && Array.isArray(memory.opened)) {
    for (const i of memory.opened) if (Number.isInteger(i) && i >= 0) unfold(i, true)
  }
  box.addEventListener('scroll', scheduleSave, { passive: true })
  if (!notes.size) {
    writing.clear()
    selected = null
    reader.replaceChildren()
    shell.classList.remove('reading')
    box.innerHTML =
      '<div class="empty"><p>这个知识库还没有笔记</p><button class="outline" data-import-here>导入到此库</button><p>也可以打开其他库的笔记，点击「移动」。</p></div>'
    box.querySelector('[data-import-here]').onclick = () => {
      openModal('import')
      $('#book').value = book
    }
    return
  }
  const keep = notes.has(wanted)
  const prior = notes.has(memory?.id)
  const id = keep
    ? wanted
    : prior
      ? memory.id
      : entries.find((e) => e.doc)?.doc.id || notes.keys().next().value
  if (prior) box.scrollTop = memory.top || 0
  if (depth !== undefined && selected?.id === id) {
    markSelection(id)
    if ($('#back')) $('#back').innerHTML = icon('arrow-left') + ' 目录'
  } else {
    await read(id, false, keep && selected?.id === id)
    if (version !== listVer || selected?.id !== id) return
    if (!keep && prior && memory.y) reader.scrollTop = memory.y
  }
  if (depth !== undefined || !prior || (keep && id !== memory.id)) reveal(id, depth, depth !== undefined)
  saveView()
}
function breadcrumb(d) {
  return [d.book, ...(d.trail || pathParts(d.folder))]
    .map((s, i) => `<button data-depth="${i}" title="打开所在文件夹">${esc(s)}</button>`)
    .join(icon('chevron-right'))
}
function locate(d, depth = 0) {
  clearTimeout(queryTimer)
  toggleLevels(false)
  shell.classList.remove('reading', 'menu')
  const local = treeData && treeBook === d.book && filter.book === d.book && treeData.locations.has(d.id)
  filter = { book: d.book }
  title = d.book
  page = 0
  asList = false
  search.value = previousQuery = ''
  $('#crumb').textContent = title
  rememberBook()
  if (local) {
    listVer++
    readVer++
    markSelection(d.id)
    reveal(d.id, depth, true)
    saveView()
  } else {
    nav()
    loadList(d.id, depth).catch(onError)
  }
}

// A queue only exists for the lifetime of this authenticated page. Keep its
// current job ID across poll failures so resuming does not resend an accepted ZIP.
const multipleZips = (entries) => entries.length > 1 && entries.every((f) => /\.zip$/i.test(f.name))
let zipQueue = null
function guardReload(e) {
  e.preventDefault()
  e.returnValue = ''
}
function clearQueue() {
  removeEventListener('beforeunload', guardReload)
  dialog.oncancel = null
  $('#close').hidden = false
  zipQueue = null
}
function sendZip(q, file) {
  const form = new FormData()
  form.append('files', file)
  form.append('book', q.book)
  form.append('fetchFiles', q.fetchFiles ? '1' : '0')
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('POST', 'api/upload')
    req.setRequestHeader('X-Library', '1')
    req.responseType = 'json'
    req.upload.onprogress = (e) => {
      if (q !== zipQueue || !e.lengthComputable) return
      $('#zipState').textContent = '上传进度 · ' + Math.floor((100 * e.loaded) / e.total) + '%'
      $('#zipProgress').value = q.index + (0.9 * e.loaded) / e.total
    }
    req.onabort = req.onerror = () => reject(new Error('上传没有完成。网络恢复后，请核对进度再继续。'))
    req.onload = () => {
      if (req.status === 401) {
        lock()
        return reject(new Error(''))
      }
      if (req.status === 200 && Number.isInteger(req.response?.id)) return resolve(req.response.id)
      const hint = {
        408: '上传超时，请确认网络连接后重试。',
        413: '这个压缩包太大，请拆成几个小包。',
        504: '服务器未及时响应，请先核对导入记录。',
      }[req.status]
      reject(new Error(req.response?.error || hint || '服务器未确认导入结果（HTTP ' + req.status + '）。'))
    }
    req.send(form)
  })
}
async function processQueue(q) {
  if (zipQueue !== q || q.busy) return
  q.busy = true
  q.pause = false
  $('#zipResume').hidden = $('#zipEnd').hidden = true
  $('#zipPause').hidden = false
  $('#zipPause').disabled = false
  $('#zipPause').textContent = '导完当前包后暂停'
  $('#error').textContent = ''
  try {
    while (q.index < q.files.length && zipQueue === q) {
      const file = q.files[q.index]
      $('#zipName').textContent = file.name
      $('#zipCount').textContent =
        `第 ${q.index + 1} / ${q.files.length} 包 · ${(file.size / 1048576).toFixed(2)} MiB`
      $('#zipProgress').value = q.index
      $('#zipState').textContent = q.id ? '正在查询上一次导入的结果' : '等待上传'
      if (!q.id) {
        const state = await api('overview')
        if (q !== zipQueue) return
        if (state.running) throw new Error('另一次导入还在进行，请等它结束后再继续。')
        q.id = await sendZip(q, file)
      }
      if (q !== zipQueue) return
      $('#zipState').textContent = '文件已上传，正在等待处理'
      let job
      for (;;) {
        const state = await api('overview')
        if (q !== zipQueue) return
        job = state.history.find((j) => j.id === q.id)
        if (!job) {
          q.id = null
          throw new Error('没有查到这个包的进度，请先查看「导入记录」。')
        }
        if (!job.running) break
        $('#zipState').textContent =
          '正在保存笔记 · 已处理 ' +
          (job.added + job.updated + job.skipped + job.failed) +
          ' / ' +
          job.total +
          ' 项'
        await new Promise((ok) => setTimeout(ok, 1200))
        if (q !== zipQueue) return
      }
      q.id = null
      if (job.failed || !['已完成', '完成，部分内容需核对'].includes(job.status)) {
        throw new Error(job.issues[0] || job.status || '无法导入这个包，请检查文件是否完整。')
      }
      q.index++
      for (const k of ['added', 'updated', 'skipped', 'attention']) q[k] += job[k]
      $('#zipTotals').textContent =
        `已完成 ${q.index} 包 · 新增 ${q.added} · 更新 ${q.updated} · 跳过 ${q.skipped} · 需核对 ${q.attention}`
      $('#zipProgress').value = q.index
      const line = document.createElement('li')
      line.textContent = `${file.name} · 新增 ${job.added} · 更新 ${job.updated} · 跳过 ${job.skipped}${job.issues.length || job.attention ? ' · 需核对' : ''}`
      $('#zipLog').prepend(line)
      if (q.pause) break
    }
  } catch (e) {
    if (q === zipQueue) $('#error').textContent = e.message || '连接中断，请确认网络恢复后继续。'
  }
  if (q !== zipQueue) return
  q.busy = false
  $('#zipPause').hidden = true
  if (q.index === q.files.length) {
    $('#zipState').textContent = '所有压缩包已导入'
    $('#zipNote').textContent = '打开「导入记录」可以逐包核对结果。'
    $('#zipEnd').hidden = false
    $('#zipEnd').textContent = '完成'
    $('#zipEnd').onclick = () => dialog.close()
    clearQueue()
  } else {
    const retry = !!$('#error').textContent
    $('#zipState').textContent = retry
      ? '已暂停，当前包的结果待确认'
      : '已暂停，下一包是 ' + q.files[q.index].name
    $('#zipResume').textContent = q.id ? '继续核对本包' : `从第 ${q.index + 1} 包继续`
    $('#zipResume').hidden = $('#zipEnd').hidden = false
  }
  refresh(true).catch(onError)
}
function startQueue(files, book, fetchFiles) {
  if (zipQueue) return
  clearTimeout(timer)
  const q = (zipQueue = {
    files: files.sort((a, b) => titleOrder.compare(a.name, b.name)),
    book,
    fetchFiles,
    index: 0,
    id: null,
    added: 0,
    updated: 0,
    skipped: 0,
    attention: 0,
  })
  addEventListener('beforeunload', guardReload)
  active = 'queue'
  $('#modalTitle').textContent = '逐包导入'
  $('#close').hidden = true
  dialog.oncancel = (e) => e.preventDefault()
  panel.innerHTML = `<div id="zipCount"></div><h3 id="zipName"></h3>
 <progress id="zipProgress" max="${files.length}" value="0"></progress>
 <b id="zipState" role="status"></b><p id="zipTotals"></p>
 <small id="zipNote">小麻雀会依次上传并保存每个包。请不要刷新或关闭页面，否则需要重新选择剩下的文件。</small>
 <button class="outline full" id="zipPause"></button>
 <button class="primary full" id="zipResume" hidden></button>
 <button class="link full" id="zipEnd" hidden>结束队列</button>
 <ul id="zipLog"></ul>`
  dialog.scrollTop = 0
  $('#zipPause').onclick = (e) => {
    q.pause = true
    e.currentTarget.disabled = true
    e.currentTarget.textContent = '处理完这个包就会暂停'
  }
  $('#zipResume').onclick = () => processQueue(q)
  $('#zipEnd').onclick = () => {
    if (!confirm('要停止后续上传吗？已保存的笔记会保留，剩下的文件需要重新选择。')) return
    clearQueue()
    dialog.close()
    refresh(true).catch(onError)
  }
  processQueue(q)
}

refresh(true)
  .then(linkedNote)
  .catch((e) => {
    if (!overview) lock()
    onError(e)
  })
