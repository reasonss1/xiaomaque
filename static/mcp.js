export const settingsTabs = (active) => `<nav class="settings-tabs" aria-label="设置分类">
 <button data-open="account" aria-pressed="${active === 'account'}">登录密码</button>
 <button data-open="appearance" aria-pressed="${active === 'appearance'}">外观</button>
 <button data-open="mcp" aria-pressed="${active === 'mcp'}">AI 接入</button>
</nav>`

export function showMcp({ panel, dialog, api, esc, icon, date, overview }) {
  panel.innerHTML = settingsTabs('mcp') + '<div class="mcp-settings"></div>'
  const root = panel.lastElementChild
  const url = location.origin + '/library/mcp'
  const config = `[mcp_servers.xiaomaque]
url = "${url}"
bearer_token_env_var = "XMQ_MCP_KEY"`
  const $ = (q) => root.querySelector(q)
  const fmt = (t) => date(t, true)
  let keys = [],
    books = []
  const rights = {
    createBook: '创建知识库',
    createDoc: '新建文档',
    editDoc: '修改正文',
    organize: '整理文档',
  }
  const events = { book: '新建知识库', create: '新建文档', update: '修改正文', organize: '整理文档' }
  const allowed = (k) =>
    Object.keys(rights)
      .filter((id) => k[id])
      .map((id) => rights[id])
  const head = `<div class="mc-endpoint"><div><b>Streamable HTTP</b><code>${esc(url)}</code></div>
  <button data-copy="url" title="复制客户端需要的地址">${icon('copy')}复制地址</button></div>
  <details class="mc-guide"><summary>怎样连接 AI 客户端</summary>
  <p>每个客户端使用单独的密钥。添加远程服务（MCP）时，复制上方地址，选择 Bearer Token 并填入密钥。需要自定义请求头时，使用 <code>Authorization: Bearer &lt;Key&gt;</code>。不要把密钥写进网址或聊天记录。</p>
  <b>Codex 的 config.toml 示例</b><pre>${esc(config)}</pre>
  <button data-copy="config">${icon('copy')}复制配置</button>
  <p>示例使用环境变量 XMQ_MCP_KEY。请在本机设置它的值并重启 Codex。只支持 OAuth 登录的客户端无法用密钥连接。</p>
  <p>连接后试着问「你能看到哪些知识库？」。更改权限后，如果工具列表没有更新，请重新连接。</p>
  </details>`
  const back = `<button class="link" data-back>${icon('chevron-left')}返回授权列表</button>`
  function render(html) {
    root.innerHTML = html + '<div class="mc-feedback" role="status"></div>'
    dialog.scrollTop = 0
  }
  function message(text) {
    const el = $('.mc-feedback')
    if (el) {
      el.textContent = text
      el.scrollIntoView({ block: 'nearest' })
    }
  }
  const current = () => dialog.open && root.isConnected
  function card(k) {
    const active = k.status === 'active'
    const names = books.filter((b) => k.books.includes(b.scope)).map((b) => esc(b.book))
    const status = { active: '有效', revoked: '已撤销', expired: '已过期' }[k.status]
    return `<div class="mc-grant">
   <div class="mc-row"><b>${esc(k.name)}</b><span class="mc-state ${active ? 'live' : ''}">${status}</span></div>
   <div class="mc-rights">目录索引${k.search ? ' · 全文检索' : ''}${k.read ? ' · 读取正文' : ''}${allowed(k).length ? `<div class="mc-writes">${allowed(k).join(' · ')}</div>` : ' · 只读'}</div>
   <details><summary>${names.length} 个知识库</summary><small>${names.join('、') || '目前没有分配知识库'}</small></details>
   <small>创建于 ${fmt(k.created)}　${k.revoked ? '撤销于 ' + fmt(k.revoked) : '到期 ' + fmt(k.expires)}</small>
   <div class="mc-row"><small>${k.lastUsed ? '调用 ' + k.uses + ' 次 · 最近 ' + fmt(k.lastUsed) : '客户端还没使用这把密钥'}</small>
   ${active ? `<div><button data-edit="${k.id}">调整权限</button><button class="danger" data-revoke="${k.id}">撤销</button></div>` : ''}</div>
  </div>`
  }
  async function list() {
    render('<p>正在加载客户端列表…</p>')
    try {
      const result = await api('mcp/keys')
      if (!current()) return
      keys = result.keys
      const order = new Map(overview.books.map((b, i) => [b.scope, i]))
      books = result.books.sort((a, b) => (order.get(a.scope) ?? Infinity) - (order.get(b.scope) ?? Infinity))
      const live = keys.filter((k) => k.status === 'active'),
        expired = keys.filter((k) => k.status !== 'active')
      render(
        head +
          `<div class="mc-row mc-list"><h3>访问密钥 · ${live.length}</h3>
    <button id="newMcpKey" class="primary">${icon('plus')}新建密钥</button></div>
    ${
      live.map(card).join('') ||
      `<div class="mc-start">${icon('shield-check')}<b>还没有连接 AI 客户端</b>
    <small>先创建一把密钥，再选择允许它查看的知识库。写入权限需要单独开启。</small></div>`
    }
    ${
      result.activity?.length
        ? `<details class="mc-old" id="mcActivity"><summary>最近的写入记录（${result.activity.length}）</summary>
      ${result.activity
        .map(
          (v) => `<div class="mc-event"><small>${fmt(v.created)} · ${esc(v.name)}</small>
       ${events[v.action]} · ${esc(v.book)}${v.title ? ' / ' + esc(v.title) : ''}</div>`
        )
        .join('')}</details>`
        : ''
    }
    ${expired.length ? `<details class="mc-old"><summary>已失效的密钥（${expired.length}）</summary>${expired.map(card).join('')}</details>` : ''}
    <small class="mc-tip">AI 的修改只保存在小麻雀。撤销密钥后，客户端不能再访问笔记，但它之前收到的内容仍可能保留。</small>`
      )
    } catch (e) {
      if (current()) message(e.message)
    }
  }
  function edit(k) {
    render(
      back +
        `<h3>${k ? '调整权限' : '新建密钥'}</h3><form id="mcForm" autocomplete="off">
  <div class="mc-fields"><label>客户端名称<input id="mcName" required maxlength="60" placeholder="例如，电脑上的 Codex" value="${esc(k?.name)}"></label>
  ${k ? `<div><b>到期时间</b><small>${fmt(k.expires)}</small></div>` : `<label>有效期<select id="mcDays">${[7, 30, 90, 365].map((n) => `<option value="${n}" ${n === 30 ? 'selected' : ''}>${n} 天</option>`).join('')}</select></label>`}</div>
  <div class="mc-row"><b>授权知识库 <span id="mcCount"></span></b><div><button type="button" class="link" id="mcAll">全选现有库</button><button type="button" id="mcNone">清空</button></div></div>
  <div class="mc-books">${books.map((b) => `<label class="tick"><input type="checkbox" name="book" value="${b.scope}" ${k?.books.includes(b.scope) ? 'checked' : ''}><span>${esc(b.book)}</span><small>${b.n}</small></label>`).join('')}</div>
  <small>以后新增的笔记也会开放给它。若只允许 AI 在新库工作，请清空选择并勾选「创建知识库」。</small>
  <b>读取权限</b>
  <label class="tick"><input type="checkbox" checked disabled><span>目录索引<small>查看库名、笔记标题、路径和版本，按标题或路径搜索</small></span></label>
  <label class="tick"><input type="checkbox" id="mcSearch" ${k?.search ? 'checked' : ''}><span>全文检索<small>在正文中查找关键词，返回包含关键词的原文片段</small></span></label>
  <label class="tick"><input type="checkbox" id="mcRead" ${k?.read ? 'checked' : ''}><span>读取正文<small>查看整篇笔记、章节或文章大纲</small></span></label>
  <b>写入权限 · 默认关闭</b>
  <label class="tick"><input type="checkbox" id="mcCreateBook" ${k?.createBook ? 'checked' : ''}><span>创建知识库<small>允许客户端建库，并自动获得新库的访问权限</small></span></label>
  <label class="tick"><input type="checkbox" id="mcCreateDoc" ${k?.createDoc ? 'checked' : ''}><span>新建文档<small>在选中的库里写新笔记，遇到同目录下的同名笔记会停止</small></span></label>
  <label class="tick"><input type="checkbox" id="mcEditDoc" ${k?.editDoc ? 'checked' : ''}><span>修改正文<small>先开启「读取正文」。改动会保留在版本历史中，可以恢复</small></span></label>
  <label class="tick"><input type="checkbox" id="mcOrganize" ${k?.organize ? 'checked' : ''}><span>整理文档<small>改标题和标签，或在同一库里移动笔记。可在「整理」里还原</small></span></label>
  <div class="mc-warning">搜索结果可能包含私人原文。写入权限对所有选中的库生效，修改前不会再次询问。请确认你信任这个客户端。</div>
  <div class="mc-actions"><button type="button" data-back>取消</button><button id="mcSave" class="primary" type="submit">${k ? '保存权限' : '生成密钥'}</button></div>
  </form>`
    )
    const boxes = [...root.querySelectorAll('[name=book]')]
    let saving = false
    const chosen = () => boxes.filter((b) => b.checked).map((b) => b.value)
    const refresh = () => {
      const n = chosen().length
      $('#mcCount').textContent = `${n} / ${boxes.length}`
      $('#mcEditDoc').disabled = !$('#mcRead').checked
      if ($('#mcEditDoc').disabled) $('#mcEditDoc').checked = false
      $('#mcSave').disabled = saving || (!n && !$('#mcCreateBook').checked) || !$('#mcName').value.trim()
    }
    for (const [id, on] of [
      ['#mcAll', true],
      ['#mcNone', false],
    ])
      $(id).onclick = () => {
        boxes.forEach((b) => (b.checked = on))
        refresh()
      }
    $('#mcForm').oninput = refresh
    refresh()
    $('#mcForm').onsubmit = async (e) => {
      e.preventDefault()
      const btn = $('#mcSave')
      if (btn.disabled) return
      const values = {
        name: $('#mcName').value.trim(),
        books: chosen(),
        search: $('#mcSearch').checked,
        read: $('#mcRead').checked,
        createBook: $('#mcCreateBook').checked,
        createDoc: $('#mcCreateDoc').checked,
        editDoc: $('#mcEditDoc').checked,
        organize: $('#mcOrganize').checked,
      }
      if (
        allowed(values).length &&
        !confirm(
          '确认允许客户端直接执行「' +
            allowed(values).join('、') +
            '」？\n范围为 ' +
            values.books.length +
            ' 个已选库' +
            (values.createBook ? '及它新建的库' : '') +
            '。'
        )
      )
        return
      saving = true
      btn.disabled = true
      try {
        const result = k
          ? await api('mcp/keys/' + k.id + '/edit', { ...values, revision: k.revision })
          : await api('mcp/keys', { ...values, days: Number($('#mcDays').value) })
        if (!current()) return
        if (k) {
          await list()
          message('设置已保存。下次访问会使用新权限。')
          return
        }
        if (!btn.isConnected) {
          await list()
          message('密钥已生成，但显示页面已关闭。请撤销这把密钥并重新创建。')
          return
        }
        render(`<div class="mc-ready">${icon('circle-check')}<h3>密钥已生成</h3></div>
     <p>密钥只显示一次，请立即保存到密码管理器。如果遗失，请撤销后重新创建。</p>
     <label>访问密钥<input id="mcOnce" spellcheck="false" type="password" autocomplete="off" readonly></label>
     <div class="mc-actions"><button id="mcReveal">显示</button><button class="primary" data-copy="key">${icon('copy')}复制密钥</button></div>
     <small>有效期至 ${fmt(result.expires)}，请只在可信客户端中使用。</small>${head}
     <button class="outline full" data-back>已保存，返回授权列表</button>`)
        $('#mcOnce').value = result.key
        $('#mcReveal').onclick = (e) => {
          const input = $('#mcOnce')
          input.type = input.type === 'password' ? 'text' : 'password'
          e.currentTarget.textContent = input.type === 'text' ? '隐藏' : '显示'
        }
      } catch (e) {
        saving = false
        if (current() && btn.isConnected) {
          message(e.message)
          refresh()
        }
      }
    }
  }
  root.onclick = async (e) => {
    const btn = e.target.closest('button')
    if (!btn) return
    const d = btn.dataset
    if (d.back !== undefined) return list()
    if (btn.id === 'newMcpKey') return edit()
    if (d.edit) return edit(keys.find((k) => k.id === d.edit))
    if (d.revoke) {
      const k = keys.find((k) => k.id === d.revoke)
      if (!confirm('撤销「' + k.name + '」的密钥？客户端会立刻失去访问权限，撤销后无法恢复。')) return
      btn.disabled = true
      try {
        await api('mcp/keys/' + k.id + '/revoke', { revision: k.revision })
        if (current()) await list()
      } catch (e) {
        btn.disabled = false
        message(e.message)
      }
    }
    if (d.copy) {
      try {
        await navigator.clipboard.writeText(
          d.copy === 'url' ? url : d.copy === 'config' ? config : $('#mcOnce').value
        )
        btn.textContent = '已复制'
      } catch {
        message('自动复制失败，请选中文字手动复制。')
      }
    }
  }
  list()
}
