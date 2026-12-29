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
          fail(new Error('本地编辑组件加载失败，请刷新重试。'))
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
  const busy = () => editor.open || versions.open || exports.open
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
    toc.innerHTML = `<div class="toc-title"><b>本文目录</b><button title="收起本文目录" aria-label="收起本文目录" id="hideOutline">${icon('x')}</button></div>
   ${hints.length ? `<div class="toc-modes"><button data-toc="heading" aria-pressed="${!auxiliary}">标题</button><button data-toc="aux" aria-pressed="${auxiliary}" title="同时显示紧邻列表、表格或代码的短段落">辅助定位</button></div>` : ''}
   <div class="toc-links">${
     all
       .map((el, i) => {
         const hint = el.tagName === 'P'
         if (!hint) depth = Number(el.tagName[1]) - minimum
         const label = el.textContent.trim() || '无文字标题'
         return `<button type="button" data-heading="${i}" class="indent-${Math.min(5, hint && entries.length ? depth + 1 : depth)}${hint ? ' auxiliary' : ''}" title="${esc(label)}">${esc(label)}</button>`
       })
       .join('') || '<p>暂无标题。编辑时将段落设为标题，即可在这里定位。</p>'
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
   ${d.source ? `<button id="historyNote" title="版本历史" aria-label="版本历史">${icon('history')}</button>` : ''}
   ${d.editable ? `<button id="writeNote" title="编辑 Markdown">${icon('pencil')}编辑</button>` : ''}
   <button id="exportNote" title="导出本篇">${icon('download')}导出</button>
   <button id="showOutline" title="本文目录" aria-label="本文目录" aria-controls="pageToc">${icon('list-tree')}</button></div>`
  }
  function attach(d) {
    current = d
    tocMode = 'heading'
    $('#showOutline').onclick = () => setToc(toc.hidden, true)
    if ($('#writeNote')) $('#writeNote').onclick = () => openEditor(d).catch(onError)
    if ($('#historyNote')) $('#historyNote').onclick = () => history(d).catch(onError)
    $('#exportNote').onclick = () => exportNote(d.id)
    buildToc()
    setToc(!narrow.matches && sticky)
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
        ? `<a class="download-row" href="${base}md" download>${icon('file-code')}<span>Markdown 源码<small>保留当前已保存版本的原始引用</small></span></a>
    <a class="download-row" href="${base}zip" download>${icon('file-archive')}<span>Markdown 与资源 ZIP<small>打包本篇引用的本地图片和附件，保留相对路径</small></span></a>`
        : ''
    }
    <button id="printPage" class="download-row">${icon('printer')}<span>打印 / 存为 PDF<small>打印当前正文，附件不随 PDF 嵌入</small></span></button>
    <p class="hint">只导出当前笔记，不含整理备注和历史版本。外部链接按原样保留，不下载外部资源。打印时可关闭浏览器的页眉和页脚。</p>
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
      throw new Error('部分图片未加载完成，请稍后重试。')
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
      await afterSave(d.id)
      toast('有新版本，已刷新笔记，请重新打开历史。')
      return
    }
    const labels = {
      latest: '当前来源',
      manual: '手动保存',
      mcp: 'MCP 保存',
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
   <div class="restore-row"><small>恢复会另存为新版本，保留已有记录。</small><button id="restore" class="primary">恢复此版</button></div>`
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
      result.textContent = '正在读取…'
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
          mode === 'diff' ? '− 对照版本的内容　+ 当前阅读版本的内容' : '对照版本 · Markdown 源码'
        if (mode === 'source') {
          result.textContent = source
          return
        }
        if (source === d.source) {
          result.textContent = '两版源码相同。'
          return
        }
        const parts = window.Diff.diffLines(source, d.source, { timeout: 450, maxEditLength: 3000 })
        if (!parts) {
          result.textContent = '差异过多，请切换到源码查看。'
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
      if (sample === undefined || !confirm('将所选版本恢复为当前正文？原内容仍可从版本历史找回。')) return
      restore.disabled = picker.disabled = true
      try {
        const result = await api('notes/' + d.id + '/restore', { target: picker.value, version: d.version })
        versions.close()
        await afterSave(d.id)
        toast(result.changed ? '已恢复并保存新版本' : '内容一致，无需恢复')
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
    if (command === 'undo' || command === 'redo') {
      cm[command]()
      cm.focus()
      return
    }
    const selected = cm.getSelection()
    const from = cm.getCursor('from'),
      to = cm.getCursor('to')
    function insert(value, offset = 0, length = 0) {
      const base = cm.indexFromPos(from)
      cm.replaceSelection(value, 'end', '+format')
      if (length) cm.setSelection(cm.posFromIndex(base + offset), cm.posFromIndex(base + offset + length))
    }
    function block(text) {
      const top = from.ch || (from.line && cm.getLine(from.line - 1)) ? '\n\n' : ''
      const bottom = to.ch < cm.getLine(to.line).length ? '\n\n' : '\n'
      insert(top + text + bottom)
    }
    cm.operation(() => {
      if (command === 'bold' || command === 'code') {
        const m = command === 'bold' ? '**' : selected.includes('`') ? '``' : '`'
        const inner = selected || (command === 'bold' ? '加粗文字' : '代码')
        if (selected.startsWith(m) && selected.endsWith(m) && selected.length > 2 * m.length)
          insert(selected.slice(m.length, -m.length))
        else insert(m + inner + m, m.length, inner.length)
      } else if (command === 'link') {
        const label = selected || '链接文字'
        insert('[' + label + '](https://)', label.length + 3, 8)
      } else if (command === 'block') {
        const marks = selected.match(/`{3,}/g) || []
        const fence = '`'.repeat(Math.max(3, ...marks.map((s) => s.length + 1)))
        block(fence + '\n' + (selected || '代码') + '\n' + fence)
      } else if (command === 'table') {
        block('| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |')
      } else {
        const last = to.line > from.line && to.ch === 0 ? to.line - 1 : to.line
        let counter = 1
        const lines = []
        for (let i = from.line; i <= last; i++) {
          const line = cm.getLine(i)
          if (command.startsWith('h')) {
            const level = Number(command.slice(1))
            lines.push((level ? '#'.repeat(level) + ' ' : '') + line.replace(/^\s{0,3}#{1,6}(?:\s+|$)/, ''))
          } else if (command === 'quote') lines.push(line.startsWith('> ') ? line.slice(2) : '> ' + line)
          else
            lines.push(
              (command === 'bullets' ? '- ' : counter++ + '. ') + line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
            )
        }
        cm.replaceRange(
          lines.join('\n'),
          { line: from.line, ch: 0 },
          { line: last, ch: cm.getLine(last).length },
          '+format'
        )
        cm.setCursor({ line: last, ch: lines.at(-1).length })
      }
    })
    cm.focus()
  }
  function dirty() {
    return !!(editing && cm && cm.getValue() !== normalize(editing.source))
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
    cm = null
    editing = false
    saving = false
    editor.close()
    editor.replaceChildren()
  }
  function cancel() {
    if (saving) return
    if (!dirty() || confirm('还有未保存的修改，确定放弃并离开？')) finishEditor()
  }
  editor.oncancel = (e) => {
    e.preventDefault()
    cancel()
  }
  editor.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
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
    if (!dirty()) {
      finishEditor()
      toast('内容未改动')
      return
    }
    const d = editing,
      source = draftValue()
    saving = true
    showError('')
    cm.setOption('readOnly', true)
    $('#saveNote').disabled = true
    $('#saveNote').textContent = '保存中…'
    try {
      const send = (confirmRemoved) =>
        api('notes/' + d.id + '/write', { source, version: d.version, confirmRemoved })
      let result = await send(false)
      if (result.removed) {
        if (!confirm('有 ' + result.removed + ' 个已有资源不再被当前正文引用。要保留原版并继续保存修改吗？'))
          return
        result = await send(true)
      }
      if (!editor.open || editing !== d) return
      finishEditor()
      toast(result.changed ? '已保存新版本' : '内容未改动')
      await afterSave(d.id)
    } catch (e) {
      if (!editor.open) {
        onError(e)
        return
      }
      showError(e.message || '保存失败，请保留草稿。')
      $('#saveDraft').hidden = false
    } finally {
      if (cm && editing === d) {
        saving = false
        cm.setOption('readOnly', false)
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
    $('#writeStatus').textContent = dirty() ? '尚未保存' : '未改动'
    $('#writeCount').textContent = cm.lineCount() + ' 行 · ' + cm.getValue().length + ' 字符'
  }
  async function preview() {
    if (!editing || !cm || editor.dataset.mode === 'write') return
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
      const warn = p.querySelector('.warn')
      warn.textContent = [
        result.attention,
        result.removed ? '有 ' + result.removed + ' 个原有资源不再引用。' : '',
      ]
        .filter(Boolean)
        .join(' ')
      warn.hidden = !warn.textContent
      p.scrollTop = top
    } catch (e) {
      if (seq === previewSeq && editing === d) showError(e.message)
    }
  }
  function mode(target) {
    if (target === 'split' && matchMedia('(max-width:760px)').matches) target = 'write'
    editor.dataset.mode = target
    for (const b of editor.querySelectorAll('[data-view]'))
      b.setAttribute('aria-pressed', String(target === b.dataset.view))
    if (cm && target !== 'preview') {
      cm.refresh()
      cm.focus()
    }
    if (target !== 'write') preview()
  }
  window.addEventListener('resize', () => {
    if (editor.open && editor.dataset.mode === 'split' && matchMedia('(max-width:760px)').matches)
      mode('write')
  })
  async function openEditor(d) {
    if (editor.open || !d.editable) return
    const task = ++run
    editing = d
    const options = ['正文', '一级标题', '二级标题', '三级标题', '四级标题', '五级标题', '六级标题']
    editor.innerHTML = `<div class="writer-wrap">
   <div class="writeTitle"><div><b>${esc(d.title)}</b><small>Markdown · <span id="writeStatus">正在打开</span></small></div>
   <button id="cancelNote">取消</button><button class="primary" id="saveNote" title="保存（Ctrl + S）" disabled>保存</button></div>
   <div class="writeBar"><div id="formatting" role="toolbar" aria-label="格式工具">
   <select id="headingLevel" aria-label="设置段落标题" title="设置段落标题"><option disabled selected value="">段落样式</option>${options.map((x, i) => `<option value="h${i}">${x}</option>`).join('')}</select>
   ${commands.map(([i, t, k]) => `<button data-command="${k}" aria-label="${t}" title="${t}">${icon(i)}<span>${t}</span></button>`).join('')}</div>
   <div class="views"><button data-view="write">编辑</button><button data-view="split">分栏</button><button data-view="preview">预览</button></div></div>
   <div id="writeError" hidden role="alert"></div>
   <div class="editorArea"><div id="markdownEditor"></div>
    <div id="renderDraft"><b>预览</b><div class="warn" hidden></div><div class="prose"></div></div></div>
   <footer><span id="writeCount"></span><button id="saveDraft" hidden>下载草稿</button><span>保存为私库版本 · 不回写语雀</span></footer>
   </div>`
    $('#cancelNote').onclick = cancel
    $('#saveNote').onclick = save
    $('#saveDraft').onclick = () => downloadCopy(draftValue())
    editor.showModal()
    $('#renderDraft').onclick = (e) => {
      if (e.target.closest('a')) e.preventDefault()
    }
    try {
      for (const script of ['codemirror', 'xml', 'markdown']) await localScript(script)
      if (!editor.open || task !== run) return
      cm = window.CodeMirror($('#markdownEditor'), {
        value: normalize(d.source),
        mode: 'markdown',
        lineWrapping: true,
        inputStyle: 'textarea',
        tabSize: 4,
        indentUnit: 4,
        dragDrop: false,
        screenReaderLabel: 'Markdown 正文',
        extraKeys: {
          'Ctrl-S': save,
          'Cmd-S': save,
          'Ctrl-B': () => format('bold'),
          'Cmd-B': () => format('bold'),
          'Ctrl-Z': 'undo',
          'Cmd-Z': 'undo',
          'Ctrl-Shift-Z': 'redo',
          'Cmd-Shift-Z': 'redo',
          'Ctrl-Y': 'redo',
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
      cm.on('change', () => {
        previewSeq++
        clearTimeout(previewTimer)
        status()
        if (editor.dataset.mode !== 'write') previewTimer = setTimeout(preview, 440)
      })
      editor.querySelector('.views').onclick = (e) => {
        const b = e.target.closest('button')
        if (b) mode(b.dataset.view)
      }
      $('#saveNote').disabled = false
      addEventListener('beforeunload', unload)
      mode(matchMedia('(min-width:1024px)').matches ? 'split' : 'write')
      status()
    } catch (e) {
      showError(e.message)
    }
  }
  return { lock, clear, attach, controls, exportNote, busy }
}
