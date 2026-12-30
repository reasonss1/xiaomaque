import { installWorkspace } from './workspace.js'
import { layoutTables } from './table-layout.js'
let editorReady
function loadEditor() {
  return (editorReady ??= import('./vendor/editor.js').catch(() => {
    editorReady = undefined
    throw new Error('编辑器未能启动，请刷新页面后重新打开。')
  }))
}
const scripts = new Map()
function localScript(name) {
  if (!scripts.has(name))
    scripts.set(
      name,
      new Promise((ok, fail) => {
        const node = document.createElement('script')
        node.src = 'vendor/' + name + '.js'
        node.onload = ok
        node.onerror = () => {
          scripts.delete(name)
          fail(new Error('编辑器未能启动，请刷新页面后重新打开。'))
        }
        document.head.append(node)
      })
    )
  return scripts.get(name)
}
const normalize = (str) => str.replace(/\r\n?/g, '\n')
function downloadCopy(text) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  link.download = '未保存草稿.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

export function createWriting({ $, reader, api, icon, esc, toast, date, onError, afterSave }) {
  const toc = $('#pageToc'),
    shade = $('#outlineShade'),
    editor = $('#composer'),
    versions = $('#revisions'),
    exports = $('#downloads')
  const narrow = matchMedia('(max-width: 1199px)')
  let current,
    cm,
    frame,
    run = 0,
    previewSeq = 0,
    previewTimer,
    editing = false,
    saving = false,
    sticky = true,
    section = -1,
    targets = [],
    tocMode = 'heading',
    jump = null
  const panes = installWorkspace({ $, reader, editor, leave })
  let savedId, readingId
  async function showSaved(id, book) {
    savedId = id
    try {
      await afterSave(id, book)
    } finally {
      savedId = undefined
    }
  }
  function activate(d) {
    if (!d?.editable || d.id === savedId || current !== d || !panes.visible() || editor.open) return
    if (readingId !== d.id) openEditor(d, true).catch(onError)
  }
  function leave() {
    if (!editor.open) return true
    if (saving) return false
    cm?.flush()
    if (dirty() && !confirm('退出会丢失刚才的修改。放弃修改吗？')) return false
    finishEditor()
    return true
  }
  const busy = () => versions.open || exports.open || (editor.open && (!cm || saving || dirty()))
  try {
    sticky = sessionStorage.getItem('xiaomaque-hide-toc') !== 'yes'
  } catch {}
  function setToc(open, remember = false) {
    toc.hidden = !open || !current
    shade.hidden = toc.hidden || !narrow.matches
    if ($('#showOutline')) $('#showOutline').setAttribute('aria-expanded', String(!toc.hidden))
    if (remember && !narrow.matches) {
      sticky = open
      try {
        sessionStorage.setItem('xiaomaque-hide-toc', open ? 'no' : 'yes')
      } catch {}
    }
    if (open) syncToc()
  }
  function clear() {
    current = null
    targets = []
    toc.replaceChildren()
    setToc(false)
  }
  function lock() {
    run++
    finishEditor()
    for (const item of [versions, exports]) {
      item.close()
      item.replaceChildren()
    }
    $('#paper').replaceChildren()
    clear()
  }
  shade.onclick = () => setToc(false)
  narrow.addEventListener('change', () => setToc(!narrow.matches && sticky))
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && narrow.matches && !toc.hidden && !busy()) {
        e.stopImmediatePropagation()
        setToc(false)
      }
    },
    true
  )
  reader.addEventListener('scroll', syncToc, { passive: true })
  reader.addEventListener('load', syncToc, true)
  new ResizeObserver(syncToc).observe(reader)
  function syncToc() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!targets.length || toc.hidden || !current || !reader.offsetHeight) return
      const wrapper = toc.querySelector('.toc-links')
      const top = reader.getBoundingClientRect().top + ($('.tools')?.offsetHeight || 0) + 45
      let index = 0
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i]
        if (!target.getClientRects().length) continue
        if (target.getBoundingClientRect().top <= top) index = i
        else break
      }
      if (
        reader.scrollHeight > reader.clientHeight + 10 &&
        reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 3
      )
        index = targets.length - 1
      if (jump && Math.abs(jump.y - reader.scrollTop) < 1) index = jump.index
      else jump = null
      if (section === index || !wrapper) return
      section = index
      wrapper.querySelector('.current')?.classList.remove('current')
      const link = wrapper.children[index]
      link.classList.add('current')
      const delta = link.getBoundingClientRect().top - wrapper.getBoundingClientRect().top
      if (delta < 0 || delta + link.offsetHeight > wrapper.clientHeight)
        wrapper.scrollTop += delta - wrapper.clientHeight / 2
    })
  }
  function buildToc() {
    section = -1
    jump = null
    const body = reader.querySelector('.prose')
    const entries = [...body.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    const hints = [...body.querySelectorAll(':scope > p')].filter((p) => {
      const t = p.textContent.trim()
      return (
        t.length > 0 &&
        t.length <= 54 &&
        !p.querySelector('img,br') &&
        p.nextElementSibling?.matches('pre,ol,ul,table,blockquote')
      )
    })
    const auxiliary = tocMode === 'aux'
    const all = auxiliary
      ? [...body.querySelectorAll('h1,h2,h3,h4,h5,h6,:scope > p')].filter(
          (n) => n.tagName !== 'P' || hints.includes(n)
        )
      : entries
    targets = all.map((el) => (el.hidden ? reader.querySelector('article>h1') : el))
    const minimum = entries.length ? Math.min(...entries.map((e) => Number(e.tagName[1]))) : 1
    let depth = 0
    toc.innerHTML = `<div class="toc-title"><b>本文目录</b><button title="隐藏章节列表" aria-label="收起本文目录" id="hideOutline">${icon('x')}</button></div>
   ${hints.length ? `<div class="toc-modes"><button data-toc="heading" aria-pressed="${!auxiliary}">标题</button><button data-toc="aux" aria-pressed="${auxiliary}" title="把列表、表格和代码前的短句也列入目录">辅助定位</button></div>` : ''}
   <div class="toc-links">${
     all
       .map((el, i) => {
         const hint = el.tagName === 'P'
         if (!hint) depth = Number(el.tagName[1]) - minimum
         const label = el.textContent.trim() || '空标题'
         return `<button type="button" data-heading="${i}" class="indent-${Math.min(5, hint && entries.length ? depth + 1 : depth)}${hint ? ' auxiliary' : ''}" title="${esc(label)}">${esc(label)}</button>`
       })
       .join('') || '<p>这篇笔记还没有小节。在编辑器里把一行文字设为标题，目录就会出现在这里。</p>'
   }</div>`
    $('#hideOutline').onclick = () => setToc(false, true)
    toc.onclick = (e) => {
      const b = e.target.closest('button')
      if (b?.dataset.toc) {
        tocMode = b.dataset.toc
        buildToc()
        return
      }
      if (!b?.hasAttribute('data-heading')) return
      if (!reader.querySelector('.raw').hidden) $('#source').click()
      const el = targets[+b.dataset.heading]
      for (let parent = el.closest('details'); parent; parent = parent.parentElement.closest('details'))
        parent.open = true
      if (narrow.matches) setToc(false)
      reader.scrollTop +=
        el.getBoundingClientRect().top - reader.getBoundingClientRect().top - $('.tools').offsetHeight - 16
      jump = { index: +b.dataset.heading, y: reader.scrollTop }
      section = -1
      syncToc()
    }
    syncToc()
  }
  function controls(d) {
    return `<div class="read-actions">
   ${d.source ? `<button id="historyNote" title="对比或恢复以前的版本" aria-label="版本历史">${icon('history')}</button>` : ''}
   ${d.editable ? `<button id="writeNote" title="用 Markdown 修改这篇笔记">${icon('pencil')}编辑</button>` : ''}
   <button id="exportNote" title="下载笔记或打印为 PDF">${icon('download')}导出</button>
   <button id="showOutline" title="查看文章各节标题" aria-label="本文目录" aria-controls="pageToc">${icon('list-tree')}</button></div>`
  }
  function attach(d, preferReader = false) {
    if (preferReader) readingId = d.id
    else if (current?.id !== d.id) readingId = null
    current = d
    tocMode = 'heading'
    $('#showOutline').onclick = () => setToc(toc.hidden, true)
    layoutTables(reader)
    if ($('#writeNote')) {
      $('#writeNote').onclick = () => openEditor(d).catch(onError)
      loadEditor().catch(() => {})
    }
    if ($('#historyNote')) $('#historyNote').onclick = () => history(d).catch(onError)
    $('#exportNote').onclick = () => exportNote(d.id)
    buildToc()
    setToc(!narrow.matches && sticky)
    activate(d)
  }
  async function exportNote(id) {
    const task = ++run
    try {
      const d = await api('notes/' + id)
      if (run !== task) return
      const base = 'api/notes/' + id + '/export/'
      exports.innerHTML = `<div class="modalhead"><h2>导出本篇</h2><button title="关闭" aria-label="关闭">${icon('x')}</button></div>
    <h3>${esc(d.title)}</h3>
    ${
      d.source
        ? `<a class="download-row" href="${base}md" download>${icon('file-code')}<span>Markdown 源码<small>下载上次保存的文字，保留文中的链接</small></span></a>
    <a class="download-row" href="${base}zip" download>${icon('file-archive')}<span>Markdown 与资源 ZIP<small>正文、已保存的图片和附件一起下载，文件位置保持不变</small></span></a>`
        : ''
    }
    <button id="printPage" class="download-row">${icon('printer')}<span>打印 / 存为 PDF<small>打开浏览器打印窗口，PDF 中不包含附件文件</small></span></button>
    <p class="hint">下载内容不含备注和历史版本。外部链接仍指向原网站。打印时可以在浏览器里隐藏页眉和页脚。</p>
    <p class="error" role="alert"></p>`
      exports.querySelector('.modalhead button').onclick = () => exports.close()
      $('#printPage').onclick = async (e) => {
        const b = e.currentTarget
        b.disabled = true
        try {
          await printDoc(d)
        } catch (err) {
          exports.querySelector('.error').textContent = err.message
        } finally {
          b.disabled = false
        }
      }
      exports.showModal()
    } catch (e) {
      onError(e)
    }
  }
  async function printDoc(d) {
    const paper = $('#paper')
    paper.innerHTML = `<h1>${esc(d.title)}</h1><div class="prose"></div>`
    const body = paper.querySelector('.prose')
    body.innerHTML = d.body
    layoutTables(body)
    const first = body.querySelector(':scope > h1:first-child')
    if (first?.textContent.trim() === d.title) first.remove()
    for (const a of body.querySelectorAll('a[href^="/"]')) a.removeAttribute('href')
    for (const item of body.querySelectorAll('details')) item.open = true
    const imgs = [...body.querySelectorAll('img')]
    try {
      await Promise.all(
        imgs.map((img) => {
          img.loading = 'eager'
          return img.decode()
        })
      )
    } catch {
      paper.replaceChildren()
      throw new Error('还有图片没有显示，请等图片加载完再打印。')
    }
    if (!exports.open) {
      paper.replaceChildren()
      return
    }
    exports.close()
    addEventListener('afterprint', () => paper.replaceChildren(), { once: true })
    window.print()
  }
  async function history(d) {
    const task = ++run
    const data = await api('notes/' + d.id + '/history')
    if (run !== task) return
    if (data.version !== d.version) {
      await showSaved(d.id)
      toast('笔记刚刚更新了，请再打开一次「版本历史」。')
      return
    }
    const labels = {
      latest: '当前来源',
      manual: '手动保存',
      mcp: 'AI 保存',
      restore: '历史恢复',
      source: '先前来源',
    }
    const summary = (row) =>
      labels[row.kind] +
      (row.version === 'source' ? '' : ' #' + row.version) +
      ' · ' +
      date(row.saved, true) +
      (row.version === data.active ? ' · 阅读中' : '')
    const initial = data.active === 'source' ? data.rows[1] || data.rows[0] : data.rows[0]
    versions.innerHTML = `<div class="modalhead"><h2>版本历史</h2><button title="关闭" aria-label="关闭">${icon('x')}</button></div>
   <div class="history-title">${esc(d.title)}</div>
   <div class="compare-bar"><label>对照版本<select id="selectVersion">${data.rows.map((v) => `<option value="${v.version}" ${v === initial ? 'selected' : ''}>${esc(summary(v))}</option>`).join('')}</select></label>
   <button class="outline" id="diffMode">查看此版源码</button></div>
   <small id="compareHint"></small><pre id="difference"></pre>
   <div class="error" role="alert"></div>
   <div class="restore-row"><small>恢复后会新增一个版本，之前的记录仍可查看。</small><button id="restore" class="primary">恢复此版</button></div>`
    versions.showModal()
    versions.querySelector('.modalhead button').onclick = () => versions.close()
    const picker = $('#selectVersion'),
      result = $('#difference'),
      restore = $('#restore')
    let request = 0,
      mode = 'diff',
      sample
    async function draw() {
      const k = ++request
      restore.disabled = true
      $('#diffMode').disabled = true
      result.textContent = '正在打开所选版本…'
      const chosen = picker.value
      try {
        const { source } = await api('notes/' + d.id + '/history/' + chosen)
        if (k !== request || !versions.open || run !== task) return
        sample = source
        if (mode === 'diff') await localScript('diff.min')
        if (k !== request || !versions.open || run !== task) return
        const same = String(data.active) === chosen
        restore.disabled = same
        $('#diffMode').disabled = false
        $('#diffMode').textContent = mode === 'diff' ? '查看此版源码' : '与当前版本对比'
        $('#compareHint').textContent =
          mode === 'diff' ? '− 仅在所选版本中　+ 仅在当前版本中' : '对照版本 · Markdown 源码'
        if (mode === 'source') {
          result.textContent = source
          return
        }
        if (source === d.source) {
          result.textContent = '这两个版本的内容完全一致。'
          return
        }
        const parts = window.Diff.diffLines(source, d.source, { timeout: 450, maxEditLength: 3000 })
        if (!parts) {
          result.textContent = '改动太多，无法逐行显示。请点「查看此版源码」。'
          return
        }
        const frag = document.createDocumentFragment()
        for (const part of parts) {
          const span = document.createElement('span')
          span.className = part.added ? 'plus' : part.removed ? 'minus' : 'same'
          span.textContent = (part.added ? '+ ' : part.removed ? '− ' : '  ') + part.value
          frag.append(span)
        }
        result.replaceChildren(frag)
        const first = result.querySelector('.minus,.plus')
        if (first) result.scrollTop = first.offsetTop - 35
      } catch (e) {
        if (versions.open) result.textContent = e.message
      }
    }
    picker.onchange = draw
    $('#diffMode').onclick = () => {
      mode = mode === 'diff' ? 'source' : 'diff'
      draw()
    }
    restore.onclick = async () => {
      if (sample === undefined || !confirm('用这个版本作为正文吗？之后仍可从「版本历史」找回现在的内容。'))
        return
      restore.disabled = picker.disabled = true
      try {
        const result = await api('notes/' + d.id + '/restore', { target: picker.value, version: d.version })
        versions.close()
        await showSaved(d.id)
        toast(result.changed ? '已将所选内容另存为新版' : '内容相同，未新增版本')
      } catch (e) {
        if (versions.open) versions.querySelector('.error').textContent = e.message
        else onError(e)
      } finally {
        restore.disabled = picker.disabled = false
      }
    }
    await draw()
  }
  for (const dlg of [versions, exports])
    dlg.onclose = () => {
      if (!dlg.open) dlg.replaceChildren()
    }

  const commands = [
    ['undo-2', '撤销', 'undo'],
    ['redo-2', '重做', 'redo'],
    ['bold', '加粗', 'bold'],
    ['list', '无序列表', 'bullets'],
    ['list-ordered', '有序列表', 'numbers'],
    ['quote', '引用', 'quote'],
    ['link-2', '链接', 'link'],
    ['code', '行内代码', 'code'],
    ['square-code', '代码块', 'block'],
    ['table', '表格', 'table'],
  ]
  function format(command) {
    if (!cm || saving) return
    cm.flush()
    cm.format(command)
  }
  function titleChanged() {
    const input = $('#noteTitle')
    return !!(input && input.value !== input.defaultValue)
  }
  function dirty() {
    return !!(editing && cm && (cm.dirty() || titleChanged()))
  }
  function draftValue() {
    const value = cm.getValue()
    return editing.source.includes('\r\n') ? value.replace(/\n/g, '\r\n') : value
  }
  function unload(e) {
    if (dirty()) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  function finishEditor() {
    clearTimeout(previewTimer)
    previewSeq++
    removeEventListener('beforeunload', unload)
    cm?.destroy()
    cm = null
    editing = false
    saving = false
    editor.close()
    panes.unmount()
    editor.replaceChildren()
  }
  function cancel() {
    if (saving) return
    const id = editing?.id
    if (leave()) readingId = id
  }
  editor.oncancel = (e) => {
    e.preventDefault()
    cancel()
  }
  editor.onkeydown = (e) => {
    if (e.key === 'Escape' && $('#viewChoices')?.hidden === false) {
      e.preventDefault()
      showViews(false)
      $('#editorMore').focus()
      return
    }
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      cancel()
      return
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      e.stopPropagation()
      save()
    }
  }
  function showError(msg) {
    if (!editor.open) return
    $('#writeError').textContent = msg
    $('#writeError').hidden = !msg
  }
  async function save() {
    if (!cm || !editing || saving) return
    cm.flush()
    if (!dirty()) {
      finishEditor()
      toast('与已保存的版本相同')
      return
    }
    const rename = titleChanged()
      ? { title: $('#noteTitle').value.trim(), arrangement: editing.arrangement }
      : {}
    if (rename.title === '') {
      $('#noteTitle').focus()
      return showError('请填写笔记标题。')
    }
    const d = editing,
      source = cm.dirty() ? draftValue() : d.source
    saving = true
    showError('')
    cm.setLocked(true)
    $('#noteTitle').disabled = true
    $('#saveNote').disabled = true
    $('#saveNote').textContent = '正在保存…'
    try {
      const send = (confirmRemoved) =>
        api('notes/' + d.id + '/write', { ...rename, source, version: d.version, confirmRemoved })
      let result = await send(false)
      if (result.removed) {
        if (!confirm('有 ' + result.removed + ' 个图片或附件链接已移除。继续保存并把旧版留在历史记录里吗？'))
          return
        result = await send(true)
      }
      if (!editor.open || editing !== d) return
      finishEditor()
      toast(result.changed ? '修改已保存' : '与已保存的版本相同')
      await showSaved(d.id)
    } catch (e) {
      if (!editor.open) {
        onError(e)
        return
      }
      showError(e.message || '没能保存这次修改，请先下载草稿。')
      $('#saveDraft').hidden = false
    } finally {
      if (cm && editing === d) {
        saving = false
        cm.setLocked(false)
        $('#noteTitle').disabled = false
        $('#saveNote').disabled = false
        $('#saveNote').textContent = '保存'
      }
    }
  }
  function status() {
    if (!cm) return
    const changes = cm.historySize()
    editor.querySelector('[data-command="undo"]').disabled = !changes.undo
    editor.querySelector('[data-command="redo"]').disabled = !changes.redo
    $('#writeStatus').textContent = dirty() ? '有修改待保存' : '未改动'
    $('#writeCount').textContent = cm.lineCount() + ' 行 · ' + cm.length() + ' 字符'
  }
  async function preview() {
    if (!editing || !cm || !['split', 'preview'].includes(editor.dataset.mode)) return
    const seq = ++previewSeq
    const d = editing,
      p = $('#renderDraft')
    try {
      const result = dirty()
        ? await api('notes/' + d.id + '/preview', { version: d.version, source: draftValue() })
        : d
      if (seq !== previewSeq || editing !== d) return
      const top = p.scrollTop
      p.querySelector('.prose').innerHTML = result.body
      layoutTables(p)
      const warn = p.querySelector('.warn')
      warn.textContent = [
        result.attention,
        result.removed ? '有 ' + result.removed + ' 个图片或附件链接已从文中移除。' : '',
      ]
        .filter(Boolean)
        .join(' ')
      warn.hidden = !warn.textContent
      p.scrollTop = top
    } catch (e) {
      if (seq === previewSeq && editing === d) showError(e.message)
    }
  }
  function showViews(open) {
    const choices = $('#viewChoices')
    if (!choices) return
    choices.hidden = !open
    $('#editorMore').setAttribute('aria-expanded', String(open))
  }
  function dismissViews(e) {
    if (editor.open && !e.target.closest('.editor-options')) showViews(false)
  }
  document.addEventListener('pointerdown', dismissViews)
  document.addEventListener('focusin', dismissViews)
  function mode(target) {
    showViews(false)
    if (target === 'split' && matchMedia('(max-width:760px)').matches) target = 'write'
    clearTimeout(previewTimer)
    previewSeq++
    cm?.flush()
    editor.dataset.mode = target
    for (const b of editor.querySelectorAll('[data-view]'))
      b.setAttribute('aria-pressed', String(target === b.dataset.view))
    if (cm && target !== 'preview') {
      cm.setLive(target === 'live')
      if (panes.focus()) cm.focus()
    }
    if (target === 'split' || target === 'preview') preview()
  }
  window.addEventListener('resize', () => {
    if (editor.open && editor.dataset.mode === 'split' && matchMedia('(max-width:760px)').matches)
      mode('write')
  })
  async function openEditor(d, automatic = false) {
    if (editor.open || !d.editable) return
    readingId = null
    const task = ++run
    editing = d
    const options = ['正文', '一级标题', '二级标题', '三级标题', '四级标题', '五级标题', '六级标题']
    editor.innerHTML = `<div class="writer-wrap">
   <div class="writeTitle"><div><label class="editable-name"><input id="noteTitle" aria-label="笔记标题" title="点击修改标题" placeholder="输入笔记标题" maxlength="300" autocomplete="off" value="${esc(d.title)}">${icon('pencil')}</label><small><span id="writeStatus">正在打开</span></small></div>
   <button data-open="move" title="移动到其他知识库或目录" aria-label="移动笔记">${icon('move')}<span>移动</span></button>
   <button id="cancelNote">取消</button><button class="primary" id="saveNote" title="保存这次修改（Ctrl + S 或 ⌘ + S）" disabled>保存</button></div>
   <div class="writeBar"><div id="formatting" role="toolbar" aria-label="格式工具">
   <select id="headingLevel" aria-label="设置段落标题" title="选择正文或标题级别"><option disabled selected value="">段落样式</option>${options.map((x, i) => `<option value="h${i}">${x}</option>`).join('')}</select>
   ${commands.map(([i, t, k]) => `<button data-command="${k}" aria-label="${t}" title="${t}">${icon(i)}<span>${t}</span></button>`).join('')}</div>
   <div class="editor-options">
    <button id="backToText" type="button">返回正文</button>
    <button id="editorMore" type="button" aria-label="更多编辑选项" title="更多编辑选项" aria-expanded="false" aria-controls="viewChoices">${icon('ellipsis')}</button>
    <div id="viewChoices" hidden>
     <button id="showShortcuts" type="button">快捷键 <small>?</small></button>
     <button data-view="live">编辑正文</button>
     <button data-view="preview">完整预览</button>
     <button data-view="write">Markdown 源码</button>
     <button data-view="split">分栏对照</button>
    </div>
   </div></div>
   <div id="writeError" hidden role="alert"></div>
   <div class="editorArea"><div id="markdownEditor"></div>
    <div id="renderDraft"><b>预览</b><div class="warn" hidden></div><div class="prose"></div></div></div>
   <footer><span id="writeCount"></span><span class="block-tip">点击左侧六点打开菜单，拖动可移动内容</span><button id="saveDraft" hidden>下载草稿</button><span>修改只保存到小麻雀</span></footer>
   </div>`
    const nameInput = $('#noteTitle')
    if (nameInput) {
      nameInput.oninput = status
      nameInput.onkeydown = (e) => {
        if (e.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          cm?.focus()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          nameInput.value = nameInput.defaultValue
          status()
          cm?.focus()
        }
      }
    }
    $('#cancelNote').onclick = cancel
    $('#saveNote').onclick = save
    $('#saveDraft').onclick = () => downloadCopy(draftValue())
    panes.mount(automatic)
    $('#renderDraft').onclick = (e) => {
      if (e.target.closest('a')) e.preventDefault()
    }
    try {
      const { create } = await loadEditor()
      if (!editor.open || task !== run || editing !== d) return
      cm = create($('#markdownEditor'), {
        source: normalize(d.source),
        save,
        nonce: document.querySelector('script[src="app.js"]').nonce,
        change() {
          previewSeq++
          clearTimeout(previewTimer)
          status()
          if (['split', 'preview'].includes(editor.dataset.mode)) previewTimer = setTimeout(preview, 440)
        },
      })
      $('#formatting').onmousedown = (e) => {
        if (e.target.closest('button')) e.preventDefault()
      }
      $('#formatting').onclick = (e) => {
        const b = e.target.closest('button')
        if (b) format(b.dataset.command)
      }
      $('#headingLevel').onchange = (e) => {
        format(e.target.value)
        e.target.value = ''
      }
      $('#editorMore').onclick = () => showViews($('#viewChoices').hidden)
      $('#showShortcuts').onclick = () => {
        showViews(false)
        cm.shortcuts()
      }
      $('#backToText').onclick = () => mode('live')
      $('#viewChoices').onclick = (e) => {
        const b = e.target.closest('[data-view]')
        if (b) mode(b.dataset.view)
      }
      $('#saveNote').disabled = false
      addEventListener('beforeunload', unload)
      mode('live')
      status()
    } catch (e) {
      showError(e.message)
    }
  }
  return { lock, clear, attach, controls, exportNote, busy, leave, activate }
}
