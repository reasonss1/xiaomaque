export const settingsTabs = (active) => `<nav class="settings-tabs" aria-label="设置分类">
 <button data-open="account" aria-pressed="${active === 'account'}">登录密码</button>
 <button data-open="mcp" aria-pressed="${active === 'mcp'}">MCP 授权</button>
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
  <button data-copy="url" title="复制服务地址">${icon('copy')}复制地址</button></div>
  <details class="mc-guide"><summary>如何接入 AI 客户端</summary>
  <p>为每个客户端创建一个 Key。选择远程 MCP 服务，填入上面的地址。认证选择 Bearer Token，粘贴 Key。如用自定义请求头，填写 <code>Authorization: Bearer &lt;Key&gt;</code>。请勿放入网址或对话。</p>
  <b>Codex 的 config.toml 示例</b><pre>${esc(config)}</pre>
  <button data-copy="config">${icon('copy')}复制配置</button>
  <p>在运行 Codex 的环境中安全设置 XMQ_MCP_KEY，再重启客户端。示例配置中不含 Key。仅支持 OAuth 登录的客户端无法直接使用此方式。</p>
  <p>试着问 AI “列出我授权的知识库，按目录整理文档索引”。客户端可分页比对文档版本。更改权限后如工具列表未更新，请重连。</p>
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
   <details><summary>${names.length} 个知识库</summary><small>${names.join('、') || '暂无可访问的知识库'}</small></details>
   <small>创建于 ${fmt(k.created)}　${k.revoked ? '撤销于 ' + fmt(k.revoked) : '到期 ' + fmt(k.expires)}</small>
   <div class="mc-row"><small>${k.lastUsed ? '调用 ' + k.uses + ' 次 · 最近 ' + fmt(k.lastUsed) : '尚未调用工具'}</small>
   ${active ? `<div><button data-edit="${k.id}">调整权限</button><button class="danger" data-revoke="${k.id}">撤销</button></div>` : ''}</div>
  </div>`
  }
  async function list() {
    render('<p>正在读取授权…</p>')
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
          `<div class="mc-row mc-list"><h3>访问 Key · ${live.length}</h3>
    <button id="newMcpKey" class="primary">${icon('plus')}新建 Key</button></div>
    ${
      live.map(card).join('') ||
      `<div class="mc-start">${icon('shield-check')}<b>尚未授权任何客户端</b>
    <small>默认只读。也可以仅允许 AI 在它新建的知识库里工作。</small></div>`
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
    ${expired.length ? `<details class="mc-old"><summary>已失效的 Key（${expired.length}）</summary>${expired.map(card).join('')}</details>` : ''}
    <small class="mc-tip">写入只影响本私库，不同步回语雀，不会公开发布。撤销可阻止后续调用，无法收回客户端已保存的内容。</small>`
      )
    } catch (e) {
      if (current()) message(e.message)
    }
  }
  function edit(k) {
    render(
      back +
        `<h3>${k ? '调整权限' : '新建 Key'}</h3><form id="mcForm" autocomplete="off">
  <div class="mc-fields"><label>客户端名称<input id="mcName" required maxlength="60" placeholder="例如 · 我的 Codex" value="${esc(k?.name)}"></label>
  ${k ? `<div><b>到期时间</b><small>${fmt(k.expires)}</small></div>` : `<label>有效期<select id="mcDays">${[7, 30, 90, 365].map((n) => `<option value="${n}" ${n === 30 ? 'selected' : ''}>${n} 天</option>`).join('')}</select></label>`}</div>
  <div class="mc-row"><b>授权知识库 <span id="mcCount"></span></b><div><button type="button" class="link" id="mcAll">全选现有库</button><button type="button" id="mcNone">清空</button></div></div>
  <div class="mc-books">${books.map((b) => `<label class="tick"><input type="checkbox" name="book" value="${b.scope}" ${k?.books.includes(b.scope) ? 'checked' : ''}><span>${esc(b.book)}</span><small>${b.n}</small></label>`).join('')}</div>
  <small>所选库今后新增的文档也可访问。只想让 AI 使用自己的新库？清空选择，再勾选「创建知识库」。</small>
  <b>读取权限</b>
  <label class="tick"><input type="checkbox" checked disabled><span>目录索引<small>列库、分页列文档、版本比对及标题和目录搜索</small></span></label>
  <label class="tick"><input type="checkbox" id="mcSearch" ${k?.search ? 'checked' : ''}><span>全文检索<small>按正文搜索，允许获取命中的原文片段</small></span></label>
  <label class="tick"><input type="checkbox" id="mcRead" ${k?.read ? 'checked' : ''}><span>读取正文<small>按文档或章节读取原文及大纲，可用于完整内容索引</small></span></label>
  <b>写入权限 · 默认关闭</b>
  <label class="tick"><input type="checkbox" id="mcCreateBook" ${k?.createBook ? 'checked' : ''}><span>创建知识库<small>新建空库，并自动加入这个 Key 的授权范围</small></span></label>
  <label class="tick"><input type="checkbox" id="mcCreateDoc" ${k?.createDoc ? 'checked' : ''}><span>新建文档<small>在授权库写入新 Markdown 文档，同名同目录不会覆盖</small></span></label>
  <label class="tick"><input type="checkbox" id="mcEditDoc" ${k?.editDoc ? 'checked' : ''}><span>修改正文<small>须先勾选「读取正文」。允许修改已有内容，可从版本历史恢复</small></span></label>
  <label class="tick"><input type="checkbox" id="mcOrganize" ${k?.organize ? 'checked' : ''}><span>整理文档<small>改标题、在同库内分目录、读取和设置标签。可在文档「整理」中恢复</small></span></label>
  <div class="mc-warning">授权内容未经脱敏，全文检索可返回原文片段。写入权限适用于全部已选库，操作直接生效。请只授权可信客户端。</div>
  <div class="mc-actions"><button type="button" data-back>取消</button><button id="mcSave" class="primary" type="submit">${k ? '保存权限' : '生成 Key'}</button></div>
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
          '允许该客户端直接执行「' +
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
          message('权限已更新，后续请求立即生效。')
          return
        }
        if (!btn.isConnected) {
          await list()
          message('Key 已创建，已离开生成页面。请撤销后重新创建。')
          return
        }
        render(`<div class="mc-ready">${icon('circle-check')}<h3>Key 已生成</h3></div>
     <p>请现在复制并妥善保管。离开此页后无法再次查看，遗失时请撤销并重新创建。</p>
     <label>访问 Key<input id="mcOnce" spellcheck="false" type="password" autocomplete="off" readonly></label>
     <div class="mc-actions"><button id="mcReveal">显示</button><button class="primary" data-copy="key">${icon('copy')}复制 Key</button></div>
     <small>有效期至 ${fmt(result.expires)}，仅交给可信客户端。</small>${head}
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
      if (!confirm('撤销「' + k.name + '」的 Key？后续请求将立即失效，此操作不能撤回。')) return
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
        message('浏览器未允许复制，请选中后手动复制。')
      }
    }
  }
  list()
}
