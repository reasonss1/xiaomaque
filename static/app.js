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
function toast(msg) {
  clearTimeout(noticeTimer)
  $('#toast').textContent = msg
  $('#toast').hidden = false
  noticeTimer = setTimeout(() => ($('#toast').hidden = true), 3800)
}
function lock() {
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
  search.value = ''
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
  $('#see').innerHTML = icon('eye')
  if (location.hash) history.replaceState(null, '', location.pathname)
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
    error: r.status === 413 ? '本批文件过大，请分批上传。' : '服务暂时不可用，请稍后重试。',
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
  $('#see').title = show ? '隐藏密码' : '显示密码'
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
  } catch (e) {
    onError(e)
  } finally {
    e.submitter.disabled = false
  }
}
$('#logout').onclick = async () => {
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
  if (dialog.open || shell.hidden) return
  if (e.key === 'Escape') shell.classList.remove('menu', 'reading')
  if (e.key === '/' && e.target !== search) {
    e.preventDefault()
    search.focus()
  }
})
search.oninput = () => {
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
function showFilter(f, label) {
  clearTimeout(queryTimer)
  asList = false
  shell.classList.remove('menu', 'reading')
  filter = f
  title = label
  page = 0
  search.value = ''
  $('#crumb').textContent = title
  nav()
  loadList().catch(onError)
}
const projectGuide = '打开一篇笔记，点击「整理」，在「关联项目」中选择项目并保存。'
function nav() {
  const o = overview,
    items = []
  const row = (i, label, n, f = {}) => {
    const index = items.push({ label, f }) - 1
    return `<button class="${JSON.stringify(f) === JSON.stringify(filter) ? 'active' : ''}" data-idx="${index}" title="${esc(label)}">${icon(i)}<span>${esc(label)}</span><small>${n}</small></button>`
  }
  $('#nav').innerHTML =
    row('notebook-text', '全部笔记', o.total) +
    row('bookmark', '待整理', o.flagged, { mode: 'flag' }) +
    row('circle-alert', '需核对', o.attention, { mode: 'attention' }) +
    row('square-pen', '语雀小记', o.short, { mode: 'short' }) +
    `<button data-open="projects" aria-haspopup="dialog" class="${filter.project ? 'active' : ''}">${icon('link-2')}<span>全部项目</span><small>${projectCatalog().length} ${icon('chevron-right')}</small></button>` +
    '<h4>知识库</h4>' +
    (o.books
      .map(({ book, n }) => row(filter.book === book ? 'folder-open' : 'folder', book, n, { book }))
      .join('') || '<p>还没有知识库</p>') +
    (o.linked.length
      ? '<h4>已关联项目</h4>' +
        o.linked.map(({ project, n }) => row('link-2', projectName(project), n, { project })).join('')
      : '')
  $('#nav').onclick = (e) => {
    const i = e.target.closest('[data-idx]')?.dataset.idx
    if (i === undefined) return
    showFilter(items[i].f, items[i].label)
  }
}
async function refresh(reload = false) {
  clearTimeout(timer)
  const prior = overview
  try {
    overview = await api('overview')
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
  const current = ++listVer
  readVer++
  const none = !overview.total && !Object.keys(filter).length && !search.value
  $('#welcome').hidden = !none
  list.hidden = reader.hidden = none
  if (none) {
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
    selected = null
    shell.classList.remove('reading')
    list.innerHTML = `<div class="cards"><div class="empty project-empty"><b>${esc(title)}</b>
   <p>尚未关联笔记</p><p>${projectGuide}</p>
   <button class="outline" data-all-notes>查看全部笔记</button></div></div>`
    reader.innerHTML = `<div class="empty">${icon('link-2')}<p>手动关联后，笔记会显示在这里。</p></div>`
    return
  }
  const priorScroll = list.querySelector('.cards')?.scrollTop || 0
  list.innerHTML = `<div class="count"><b>${search.value ? '搜索结果' : '笔记列表'} · ${total}</b>${filter.book ? '<button data-mode="tree">' + icon('folder') + ' 目录</button>' : '<small>最近更新</small>'}</div>
 <div class="cards">${
   rows
     .map(
       (d) => `<button data-id="${d.id}" class="card">
 <strong>${d.flag ? icon('bookmark') : ''}${d.attention ? icon('circle-alert') : ''}${esc(d.title)}</strong>
 <span>${esc(d.summary || '暂无文字摘要')}</span><small><b>${esc(d.book)}</b>${date(d.modified)}</small></button>`
     )
     .join('') || '<div class="empty">当前没有匹配的笔记</div>'
 }</div>
 ${total > 60 ? `<div class="pages"><button data-page="-1" ${!page ? 'disabled' : ''}>上一页</button> ${page + 1} / ${Math.ceil(total / 60)} <button data-page="1" ${page + 1 >= Math.ceil(total / 60) ? 'disabled' : ''}>下一页</button></div>` : ''}`
  const keep = rows.some((d) => d.id === wanted)
  if (keep) list.querySelector('.cards').scrollTop = priorScroll
  if (rows.length) await read(keep ? wanted : rows[0].id, false, keep)
  else {
    selected = null
    shell.classList.remove('reading')
    reader.innerHTML = `<div class="empty">${icon('book-open')}<p>${overview.total ? '切换到其他知识库，或换个词搜索。' : '导入笔记后，在这里阅读和整理。'}</p></div>`
  }
}
list.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.mode) {
    clearTimeout(queryTimer)
    search.value = ''
    page = 0
    asList = b.dataset.mode === 'list'
    return loadList(selected?.id).catch(onError)
  }
  if (b.dataset.fold && treeData)
    return treeData.folders.forEach((_, i) => unfold(i, b.dataset.fold === 'open'))
  if (b.hasAttribute('data-branch'))
    return unfold(+b.dataset.branch, b.getAttribute('aria-expanded') !== 'true')
  if (b.hasAttribute('data-all-notes')) return showFilter({}, '全部笔记')
  if (b.dataset.id) read(b.dataset.id).catch(onError)
  if (b.dataset.page) {
    page += Number(b.dataset.page)
    loadList().catch(onError)
  }
}
async function read(id, open = true, keep = false) {
  const v = ++readVer
  const d = await api('notes/' + encodeURIComponent(id))
  if (v !== readVer || !overview) return
  selected = d
  for (const card of list.querySelectorAll('[data-id]')) {
    const isCurrent = +card.dataset.id === d.id
    card.classList.toggle('chosen', isCurrent)
    if (isCurrent) card.setAttribute('aria-current', 'true')
    else card.removeAttribute('aria-current')
  }
  if (open) shell.classList.add('reading')
  const scroll = keep ? reader.scrollTop : 0
  reader.innerHTML = `<div class="tools"><button class="back" title="返回列表" id="back">${icon('arrow-left')} 列表</button>
 <button id="flag" class="${d.flag ? 'marked' : ''}">${icon('bookmark')}${d.flag ? '已选入待整理' : '待整理'}</button>
 <button data-open="edit">${icon('pencil-line')} 整理</button>
 ${d.source ? '<button id="source">' + icon('file-text') + ' 原文</button>' : ''}</div>
 <article><nav class="folder crumbs" aria-label="所在目录">${icon('folder')}${breadcrumb(d)}</nav>
 <h1>${esc(d.title)}</h1>
 <div class="meta">${esc(d.origin)} · ${esc(d.kind)} · ${date(d.modified, true)}
 ${/^https:\/\/www\.yuque\.com\//.test(d.url) ? `<a href="${esc(d.url)}" target="_blank" rel="noreferrer noopener">语雀打开 ${icon('arrow-up-right')}</a>` : ''}</div>
 ${d.tags ? '<p class="tags">' + icon('tags') + esc(d.tags) + '</p>' : ''}
 ${d.attention ? '<div class="warn">' + icon('circle-alert') + esc(d.attention) + '</div>' : ''}
 ${d.project || d.memo ? `<div class="memo"><b>${esc(projectName(d.project) || '整理备注')}</b>${d.memo ? '<p>' + esc(d.memo) + '</p>' : ''}</div>` : ''}
 <div class="prose"></div><pre class="raw" hidden></pre></article>`
  reader.querySelector('.prose').innerHTML = d.body
  const first = reader.querySelector('.prose > h1:first-child')
  if (first?.textContent.trim() === d.title) first.remove()
  reader.querySelector('.crumbs').onclick = (e) => {
    const b = e.target.closest('[data-depth]')
    if (b) locate(d, +b.dataset.depth)
  }
  if (treeData) $('#back').innerHTML = icon('arrow-left') + ' 目录'
  $('#back').onclick = () => shell.classList.remove('reading')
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
      $('#source').innerHTML = raw.hidden ? icon('file-text') + ' 原文' : icon('book-open') + ' 阅读'
    }
  reader.scrollTop = scroll
}
async function update(d, flag, project, memo) {
  await api('notes/' + d.id, { flag, project, memo })
  if (dialog.open) dialog.close()
  await refresh(true)
  toast(flag ? '已加入待整理，仅自己可见' : '整理信息已保存')
}
function linkedNote() {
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
  checkbox('fetchFiles', '尝试从语雀资源域名下载图片和附件', c) +
  '<small>勾选后服务器会向语雀的资源域名请求文件。未能保存的图片会标为需核对。</small>'
const primary = (label) => `<button class="primary full" type="submit">${label}</button>`
function openModal(name) {
  const d = selected,
    c = overview.connection
  active = name
  $('#modalTitle').textContent = {
    import: '导入笔记',
    projects: '全部项目',
    sync: '语雀同步',
    account: '修改后台密码',
    edit: '整理笔记',
    history: '导入记录',
  }[name]
  $('#error').textContent = ''
  if (name === 'projects') {
    const projects = projectCatalog()
    panel.innerHTML = `<div class="memo">${projectGuide} 项目只由你手动关联。</div>
   <div class="project-list">${
     projects
       .map(
         (p, i) => `<button data-project-index="${i}" aria-pressed="${filter.project === p.id}">
    <span>${esc(p.name)}</span><small class="${p.n ? 'linked' : ''}">${p.n ? esc(p.n) + ' 篇笔记' : '未关联'}</small>${icon('chevron-right')}</button>`
       )
       .join('') || '<p>还没有项目。可在本机配置目录的 projects.json 中添加项目，重启小麻雀后即可选择。</p>'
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
    panel.innerHTML = `<form><div class="memo">私库保留原文及图片，不会自动发布。只有在公开展示前，才需要另行脱敏和审核。</div>
  <label id="drop">${icon('folder-up')}<b id="picked">点击选择文件，或拖到这里</b>
  <small>语雀 .lakebook、ZIP、Markdown、HTML、TXT、DOCX、PDF</small>
  <input type="file" name="files" id="files" multiple required></label>
  <small>每批最多 100 个文件，共计 1 GB 以内，单个不超过 512 MB。PDF 保留为下载附件。</small>
  <label>归入知识库（可选）<input id="book" maxlength="120" placeholder="留空使用知识库名或压缩包名"></label>
  <p class="hint">使用 Yuque Exporter 时，压缩整个 yuque_export 文件夹，保留 .assets 并留空上方名称。按文档 ID 更新，缺少 ID 时请保持知识库名和文件路径不变。</p>
  ${fetchOption(false)}${primary('开始导入')}</form>
  <button class="link" data-open="sync">已有语雀 Token？连接语雀 ${icon('chevron-right')}</button>`
    const files = $('#files')
    files.onchange = () => {
      const entries = [...files.files],
        separate = multipleZips(entries)
      $('#picked').textContent = separate
        ? `已选 ${entries.length} 个 ZIP，将按文件名依次上传`
        : entries.length === 1
          ? entries[0].name
          : '已选 ' + entries.length + ' 个文件'
      panel.querySelector('button[type="submit"]').textContent = separate ? '开始逐包导入' : '开始导入'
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
  <p>从语雀单向读取个人知识库。不会回写语雀，源端删除的文档也会在这里保留。文件导入和接口同步的笔记可能重复。</p>
  <p class="hint">如果你的账号需要付费才能创建 Token，可以先用 <button type="button" class="link" data-open="import">文件导入</button>。</p>
  <label>语雀访问令牌 <a href="https://www.yuque.com/settings/tokens" target="_blank" rel="noreferrer">去语雀设置 ${icon('arrow-up-right')}</a>
  <input type="password" id="token" autocomplete="off" maxlength="512" placeholder="${c ? '留空沿用已保存的令牌' : '输入有读取权限的 Token'}" ${c ? '' : 'required'}></label>
  <small>只授予所需的读取权限。令牌在服务器上加密保存，可随时断开。</small>
  ${checkbox('short', '同时读取个人小记（需小记权限）', c?.notes)}
  ${checkbox('auto', '每 6 小时自动同步一次', c?.auto)}
  ${fetchOption(c?.fetchFiles)}
  ${primary(c ? '保存并同步' : '验证并开始同步')}</form>
  ${c ? '<button class="link danger" id="disconnect">断开连接并清除令牌</button>' : ''}`
  if (name === 'account')
    panel.innerHTML = `<form>
 <label>原密码<input required type="password" id="old" autocomplete="current-password"></label>
 <label>新密码<input type="password" id="new" autocomplete="new-password" minlength="12" required placeholder="至少 12 个字符"></label>
 <label>再次输入新密码<input type="password" id="confirm" autocomplete="new-password" required></label>
 <small>修改成功后，其他设备将需要重新登录。</small>${primary('更新密码')}</form>`
  if (name === 'edit')
    panel.innerHTML = `<form><h3>${esc(d.title)}</h3>
 ${checkbox('queue', '加入待整理', d.flag)}
 <label>关联项目<select id="project"><option value="">暂不关联</option>${projectCatalog()
   .map((p) => `<option value="${esc(p.id)}" ${d.project === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
   .join('')}</select></label>
 <label>整理备注<textarea id="memo" rows="5" maxlength="8000" placeholder="记录问题、解决思路、结果和需要脱敏的细节">${esc(d.memo)}</textarea></label>
 <small>仅自己可见。关联项目不会修改公开页面。</small>${primary('保存整理信息')}</form>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  const form = panel.querySelector('form')
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault()
      const btn = e.submitter,
        label = btn.textContent
      btn.disabled = true
      btn.textContent = '正在处理…'
      $('#error').textContent = ''
      try {
        if (name === 'edit')
          return await update(d, $('#queue').checked, $('#project').value, $('#memo').value)
        if (name === 'account') {
          if ($('#new').value !== $('#confirm').value) throw new Error('两次新密码不一致。')
          await api('password', { old: $('#old').value, pass: $('#new').value })
          dialog.close()
          return toast('后台密码已更新')
        }
        if (name === 'import') {
          const entries = [...$('#files').files]
          if (
            entries.length > 100 ||
            entries.reduce((n, f) => n + f.size, 0) > 999000000 ||
            entries.some((f) => f.size > 512 * 1024 ** 2)
          )
            throw new Error('文件过大或数量过多，请分批导入。')
          if (multipleZips(entries)) return startQueue(entries, $('#book').value, $('#fetchFiles').checked)
          const data = new FormData(form)
          data.append('book', $('#book').value)
          data.append('fetchFiles', $('#fetchFiles').checked ? '1' : '0')
          btn.textContent = '正在上传，请保持页面打开…'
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
        if (!confirm('将清除语雀令牌，已导入的笔记仍会保留。确认断开？')) return
        await api('disconnect', {})
        dialog.close()
        await refresh()
        toast('已断开语雀连接')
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
      .join('') || '<p>还没有导入记录。</p>'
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
function resetTree() {
  treeBook = ''
  treeOpen.clear()
  treeData = null
  asList = false
}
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
function treeHeader(n) {
  return `<div class="count tree-head"><b>目录 · ${n}</b><div><button data-fold="open">展开</button><button data-fold="close">收起</button><button data-mode="list">列表</button></div></div>`
}
function treeMarkup(nodes) {
  const folders = [],
    locations = new Map()
  function draw(nodes, parents) {
    return nodes
      .map(({ name, doc, n, key, duplicate, children }) => {
        const branch = !!children,
          idx = branch ? folders.push(key) - 1 : -1
        if (doc) locations.set(doc.id, parents)
        const open = treeOpen.has(key)
        const glyph = branch
          ? `<button class="twist" data-branch="${idx}" aria-expanded="${open}" aria-label="${esc(name)} 的子目录">${icon('chevron-right')}</button>`
          : ''
        const text = `<span>${esc(name)}${duplicate ? ' · #' + doc.id : ''}</span>`
        const count = branch ? `<small>${n}</small>` : ''
        const label = doc
          ? `<button class="node-label" data-id="${doc.id}" title="${esc(name)}">${icon(doc.attention ? 'circle-alert' : doc.flag ? 'bookmark' : 'file-text')}${text}${count}</button>`
          : `<button class="node-label directory" data-branch="${idx}" aria-expanded="${open}" title="${esc(name)}">${icon('folder')}${text}${count}</button>`
        return `<li><div class="node-row${branch ? '' : ' leaf'}">${glyph}${label}</div>${branch ? `<ul data-group="${idx}" ${open ? '' : 'hidden'}>${draw(children, [...parents, idx])}</ul>` : ''}</li>`
      })
      .join('')
  }
  const html = draw(nodes, [])
  return { folders, locations, html }
}
function unfold(i, open) {
  if (!treeData || !treeData.folders[i]) return
  const k = treeData.folders[i]
  if (open) treeOpen.add(k)
  else treeOpen.delete(k)
  list.querySelector(`[data-group="${i}"]`).hidden = !open
  for (const btn of list.querySelectorAll(`[data-branch="${i}"]`))
    btn.setAttribute('aria-expanded', String(open))
}
function reveal(id, focusDepth) {
  if (!treeData || !treeData.locations.has(id)) return
  const parents = treeData.locations.get(id)
  for (const i of parents) unfold(i, true)
  const target =
    focusDepth > 0 && parents[focusDepth - 1] !== undefined
      ? list
          .querySelector(`[data-branch="${parents[focusDepth - 1]}"]`)
          .closest('.node-row')
          .querySelector('.node-label')
      : list.querySelector(`[data-id="${id}"]`)
  if (!target) return
  if (focusDepth !== undefined) target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'nearest' })
}
async function bookTree(version, wanted, depth) {
  const book = filter.book
  if (treeBook !== book) {
    treeBook = book
    treeOpen.clear()
  }
  const scroll = treeData ? list.querySelector('.tree-body')?.scrollTop || 0 : 0
  const notes = new Map()
  for (let p = 0; ; p++) {
    const { rows, total } = await api('notes?' + new URLSearchParams({ book, page: p }))
    if (version !== listVer) return
    const before = notes.size
    for (const d of rows) if (d.book === book) notes.set(d.id, d)
    if (notes.size >= total || !rows.length || notes.size === before) break
  }
  const entries = pathTree([...notes.values()])
  treeData = treeMarkup(entries)
  list.innerHTML = treeHeader(notes.size) + `<div class="tree-body"><ul>${treeData.html}</ul></div>`
  if (!notes.size) {
    selected = null
    reader.replaceChildren()
    shell.classList.remove('reading')
    list.querySelector('.tree-body').textContent = '这个知识库还没有笔记。'
    return
  }
  const keep = notes.has(wanted)
  const id = keep ? wanted : entries.find((e) => e.doc)?.doc.id || notes.keys().next().value
  if (keep) list.querySelector('.tree-body').scrollTop = scroll
  await read(id, false, keep && selected?.id === id)
  if (version === listVer && selected?.id === id) reveal(id, depth)
}
function breadcrumb(d) {
  return [d.book, ...pathParts(d.folder)]
    .map((s, i) => `<button data-depth="${i}" title="在目录中定位">${esc(s)}</button>`)
    .join(icon('chevron-right'))
}
function locate(d, depth) {
  clearTimeout(queryTimer)
  shell.classList.remove('reading', 'menu')
  filter = { book: d.book }
  title = d.book
  page = 0
  asList = false
  search.value = ''
  $('#crumb').textContent = title
  nav()
  loadList(d.id, depth).catch(onError)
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
      $('#zipState').textContent = '正在上传 · ' + Math.floor((100 * e.loaded) / e.total) + '%'
      $('#zipProgress').value = q.index + (0.9 * e.loaded) / e.total
    }
    req.onabort = req.onerror = () => reject(new Error('上传中断，请检查网络后继续。'))
    req.onload = () => {
      if (req.status === 401) {
        lock()
        return reject(new Error(''))
      }
      if (req.status === 200 && Number.isInteger(req.response?.id)) return resolve(req.response.id)
      const hint = {
        408: '上传超时，请检查网络。',
        413: '单包过大，请缩小本包。',
        504: '网关超时，请稍后重试。',
      }[req.status]
      reject(new Error(req.response?.error || hint || '未收到导入确认（HTTP ' + req.status + '）。'))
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
  $('#zipPause').textContent = '本包完成后暂停'
  $('#error').textContent = ''
  try {
    while (q.index < q.files.length && zipQueue === q) {
      const file = q.files[q.index]
      $('#zipName').textContent = file.name
      $('#zipCount').textContent =
        `第 ${q.index + 1} / ${q.files.length} 包 · ${(file.size / 1048576).toFixed(2)} MiB`
      $('#zipProgress').value = q.index
      $('#zipState').textContent = q.id ? '正在核对任务' : '准备上传'
      if (!q.id) {
        const state = await api('overview')
        if (q !== zipQueue) return
        if (state.running) throw new Error('服务器正在导入其他文件，请待其完成后继续。')
        q.id = await sendZip(q, file)
      }
      if (q !== zipQueue) return
      $('#zipState').textContent = '上传已完成，等待入库'
      let job
      for (;;) {
        const state = await api('overview')
        if (q !== zipQueue) return
        job = state.history.find((j) => j.id === q.id)
        if (!job) {
          q.id = null
          throw new Error('找不到本包任务，请核对导入记录后再试。')
        }
        if (!job.running) break
        $('#zipState').textContent =
          '正在入库 · 已处理 ' +
          (job.added + job.updated + job.skipped + job.failed) +
          ' / ' +
          job.total +
          ' 项'
        await new Promise((ok) => setTimeout(ok, 1200))
        if (q !== zipQueue) return
      }
      q.id = null
      if (job.failed || !['已完成', '完成，部分内容需核对'].includes(job.status)) {
        throw new Error(job.issues[0] || job.status || '导入失败，请检查本包。')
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
    if (q === zipQueue) $('#error').textContent = e.message || '网络异常，请检查后继续。'
  }
  if (q !== zipQueue) return
  q.busy = false
  $('#zipPause').hidden = true
  if (q.index === q.files.length) {
    $('#zipState').textContent = '全部导入完成'
    $('#zipNote').textContent = '可在「导入记录」查看近期任务。'
    $('#zipEnd').hidden = false
    $('#zipEnd').textContent = '完成'
    $('#zipEnd').onclick = () => dialog.close()
    clearQueue()
  } else {
    const retry = !!$('#error').textContent
    $('#zipState').textContent = retry
      ? '已暂停 · 本包未确认完成'
      : '已暂停 · 下一包为 ' + q.files[q.index].name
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
 <small id="zipNote">每包入库后自动上传下一包。请保持本页打开，关闭或刷新后需要重新选择未完成的包。</small>
 <button class="outline full" id="zipPause"></button>
 <button class="primary full" id="zipResume" hidden></button>
 <button class="link full" id="zipEnd" hidden>结束队列</button>
 <ul id="zipLog"></ul>`
  dialog.scrollTop = 0
  $('#zipPause').onclick = (e) => {
    q.pause = true
    e.currentTarget.disabled = true
    e.currentTarget.textContent = '本包完成后将暂停'
  }
  $('#zipResume').onclick = () => processQueue(q)
  $('#zipEnd').onclick = () => {
    if (!confirm('结束本次队列？已入库的笔记保留，未完成的包需要重新选择。')) return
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
