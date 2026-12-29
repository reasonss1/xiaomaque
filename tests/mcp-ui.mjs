// Uses an isolated store, generated credentials, loopback transport and synthetic content only.
import { chromium } from 'playwright'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createInstance } from './instance.mjs'
import assert from 'node:assert/strict'
import { store, hash } from '../store.mjs'
import { changes } from './mcp-changes.mjs'

const instance = await createInstance()
const { dir, origin, root } = instance
const url = root + 'mcp'
const password = instance.setup()
const s = store(join(dir, 'data'), randomBytes(48).toString('hex'))
const source = '# 示例\n\n中文🐦\u0000保留\n\n## 小节\n\n段落一\n\n## 小节\n\n段落二'
const book = '笔记示例'
function insert(id, b, title, content) {
  s.save({
    external: 'file:' + hash(String(id)),
    origin: 'file',
    book: b,
    title,
    folder: '文件夹',
    body: '<h1>示例</h1><p>中文🐦</p><h2>小节</h2><p>段落一</p><h2>小节</h2><p>段落二</p>',
    plain: content.replaceAll('\x00', ''),
    source: content,
  })
}
insert(1, book, '测试记录', source)
insert(2, '其他示例', '另一本的文章', '未授权的示例内容')
insert(3, book, '测试记录', '没有标题')
for (let i = 4; i <= 28; i++) insert(i, '示例库 ' + i, '其他文档', '示例内容')
s.db.exec("UPDATE docs SET memo='模拟专属备注',project='模拟项目' WHERE id=1")
let browser
const clients = []
async function connect(token) {
  const client = new Client({ name: 'integration-test', version: '1.0.0' })
  clients.push(client)
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  })
  await client.connect(transport)
  return client
}
const call = (client, name, args = {}) => client.callTool({ name: 'library_' + name, arguments: args })
async function ok(client, name, args) {
  const r = await call(client, name, args)
  assert(!r.isError, r.content[0]?.text?.slice(0, 160))
  const data = JSON.parse(r.content[0].text)
  assert.deepEqual(r.structuredContent, data)
  assert(!JSON.stringify(data).includes('模拟专属备注'))
  return data
}
async function denied(client, name, args) {
  let error = false
  try {
    error = (await call(client, name, args)).isError
  } catch {
    error = true
  }
  assert(error, 'unexpectedly allowed ' + name)
}
async function run() {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6700)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(origin + '/')
      ? r.continue()
      : r.abort()
  )
  const click = (s) => page.locator(s).first().click(),
    wait = (s) => page.locator(s).first().waitFor()
  const snap = async (n) => {
    if (process.env.XMQ_SHOTS) await page.screenshot({ path: process.env.XMQ_SHOTS + '/' + n + '.png' })
  }
  const list = async () => (await page.request.get(root + 'api/mcp/keys')).json()
  const post = (path, data) =>
    page.request.post(root + 'api/mcp/keys' + path, { data, headers: { Origin: origin, 'X-Library': '1' } })
  const fits = async () =>
    assert(await page.locator('#modal').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.goto(root)
  await wait('#pass')
  assert.equal((await fetch(root + 'api/mcp/keys')).status, 401)
  await page.fill('#pass', password)
  await click('#auth .primary')
  await wait('#sidebar')
  assert(await page.locator('.person div').evaluate((e) => e.offsetHeight < 50))
  await click('[data-open=account]')
  await click('[data-open=mcp]')
  await wait('#newMcpKey')
  await snap('settings')
  assert.equal((await page.request.post(url, { data: {} })).status(), 401)
  assert.equal((await page.request.post(root + 'api/mcp/keys', { data: {} })).status(), 403)
  assert.equal((await list()).keys.length, 0)
  const ids = (await list()).books
  const bid = ids.find((b) => b.book === book).scope,
    other = ids.find((b) => b.book === '其他示例').scope
  const grant = { name: '集成验证', read: true, search: true, books: [bid] }
  assert.equal((await post('', { ...grant, books: [], days: 30 })).status(), 400)
  assert.equal((await post('', { ...grant, books: ['0'.repeat(64)], days: 30 })).status(), 400)
  await click('#newMcpKey')
  await page.fill('#mcName', '本地助手')
  assert(await page.locator('#mcSave').isDisabled())
  await click('#mcAll')
  assert.equal(await page.locator('[name="book"]:checked').count(), 27)
  await click('#mcNone')
  await click('[value="' + bid + '"]')
  await click('#mcRead')
  await click('#mcSearch')
  await fits()
  await snap('edit')
  await click('#mcSave')
  await wait('#mcOnce')
  const token = await page.inputValue('#mcOnce')
  assert(/^lib_[\w-]{43}$/.test(token))
  assert.equal(await page.locator('#mcOnce').getAttribute('type'), 'password')
  await click('#mcReveal')
  await click('#mcReveal')
  await click('[data-back]')
  await wait('[data-edit]')
  assert(
    !(await page.evaluate(
      (t) =>
        document.documentElement.innerHTML.includes(t) ||
        JSON.stringify(localStorage).includes(t) ||
        JSON.stringify(sessionStorage).includes(t),
      token
    ))
  )
  const meta = await list()
  assert(!JSON.stringify(meta).includes(token) && !JSON.stringify(meta).includes(hash(token)))
  assert.equal(s.db.prepare('SELECT digest FROM mcp_grants').get().digest, hash(token))
  const headers = { Authorization: 'Bearer ' + token }
  const legacy = async (method, params) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    assert.equal(response.status, 200)
    const data = await response.text()
    return JSON.parse(
      data
        .split('\n')
        .find((l) => l.startsWith('data:'))
        ?.slice(5) || data
    ).result
  }
  assert.equal(
    (
      await legacy('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'earlier', version: '1' },
      })
    ).protocolVersion,
    '2025-11-25'
  )
  assert.equal((await legacy('tools/list', {})).tools.length, 6)
  assert.equal(
    (await legacy('tools/call', { name: 'library_list_books', arguments: {} })).structuredContent.books
      .length,
    1
  )
  console.log('Legacy Streamable HTTP initialization, discovery and tool call OK')
  assert.equal((await fetch(root + 'api/mcp/keys', { headers })).status, 401)
  assert.equal((await fetch(root + 'api/notes', { headers })).status, 401)
  assert.equal(
    (await fetch(url, { headers: { ...headers, Origin: 'https://different.invalid' } })).status,
    403
  )
  assert.equal((await fetch(url, { headers })).status, 405)
  console.log('Owner-only management, browser protections, one-time issuance and scope validation OK')
  const c = await connect(token)
  const tools = (await c.listTools()).tools
  assert.equal(tools.length, 6)
  assert(tools.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint))
  assert.deepEqual((await ok(c, 'list_books')).books, [{ book_id: bid, name: book, count: 2 }])
  const first = await ok(c, 'list_docs', { limit: 1 })
  assert.equal(first.next_after_id, 1)
  assert.deepEqual(
    (await ok(c, 'list_docs', { after_id: first.next_after_id })).items.map((x) => x.doc_id),
    [3]
  )
  assert.equal((await ok(c, 'list_docs', { book_id: other })).items.length, 0)
  assert.equal((await ok(c, 'search', { query: '段落二' })).items.length, 1)
  assert.equal((await ok(c, 'search', { query: '未授权' })).items.length, 0)
  assert.equal((await ok(c, 'search', { query: '专属备注' })).items.length, 0)
  await denied(c, 'get_doc', { doc_id: 2 })
  await denied(c, 'get_doc_section', { doc_id: 2, section_id: 1 })
  const version = first.items[0].version
  let full = '',
    offset = 0
  do {
    const r = await ok(c, 'get_doc', { doc_id: 1, version, offset, limit: 4 })
    full += r.text
    offset = r.next_offset
  } while (offset !== null)
  assert.equal(full, source)
  const outline = await ok(c, 'get_doc_outline', { doc_id: 1 })
  assert.deepEqual(
    outline.items.map((x) => x.section_id),
    [1, 2, 3]
  )
  assert.equal((await ok(c, 'get_doc_section', { doc_id: 1, section_id: 3 })).text, '段落二')
  console.log(
    'SDK handshake, six read-only tools, per-book isolation, search, pagination, Unicode, duplicate headings OK'
  )
  s.db
    .prepare(
      "INSERT INTO writing_history(doc,kind,saved,source,body,plain,attention) VALUES(1,'manual',?,?,?,?,?)"
    )
    .run(new Date().toISOString(), '本地新版本', '<p>本地新版本</p>', '本地新版本', '')
  await denied(c, 'get_doc', { doc_id: 1, version })
  assert.equal((await ok(c, 'get_doc', { doc_id: 1 })).text, '本地新版本')
  assert.notEqual((await ok(c, 'list_docs')).items[0].version, version)
  assert.equal((await ok(c, 'search', { query: '新版本' })).items.length, 1)
  assert.equal((await ok(c, 'search', { query: '段落二' })).items.length, 0)
  insert(29, book, '新增记录', '新增文档')
  insert(30, '新建知识库', '新增记录', '新库未授权')
  assert.equal((await ok(c, 'list_docs')).items.length, 3)
  const res = await post('', { ...grant, read: false, books: [other], days: 7 })
  const second = await res.json(),
    c2 = await connect(second.key)
  assert.equal((await c2.listTools()).tools.length, 3)
  assert((await ok(c2, 'search', { query: '未授权' })).items[0].snippet)
  await denied(c2, 'get_doc', { doc_id: 2 })
  await denied(c2, 'get_doc', { doc_id: 1 })
  s.db.prepare('UPDATE mcp_grants SET expires=0 WHERE id=?').run(second.id)
  assert.equal((await fetch(url, { headers: { Authorization: 'Bearer ' + second.key } })).status, 401)
  console.log('Manual revision, incremental versions, new book excluded, independent Key and expiry OK')
  await page.setViewportSize({ width: 375, height: 760 })
  await fits()
  await snap('mobile-list')
  await click('[data-edit]')
  await click('#mcSearch')
  await click('#mcRead')
  await fits()
  await snap('mobile-edit')
  await click('#mcSave')
  await wait('[data-edit]')
  await denied(c, 'get_doc', { doc_id: 1 })
  assert.equal((await ok(c, 'search', { query: '新版本' })).items.length, 0)
  const hit = await ok(c, 'search', { query: '测试记录' })
  assert.equal(hit.items.length, 2)
  assert(!('snippet' in hit.items[0]))
  assert.equal((await c.listTools()).tools.length, 3)
  const init = meta.keys[0]
  assert.equal((await post('/' + init.id + '/edit', { ...grant, revision: init.revision })).status(), 409)
  await click('[data-edit]')
  await click('#mcNone')
  await click('[value="' + other + '"]')
  await click('#mcRead')
  await click('#mcSave')
  await wait('[data-edit]')
  await denied(c, 'get_doc', { doc_id: 1 })
  assert((await ok(c, 'get_doc', { doc_id: 2 })).text.includes('未授权'))
  assert((await list()).keys.find((k) => k.id === init.id).uses > 0)
  page.once('dialog', (d) => d.accept())
  await click('[data-revoke]')
  await wait('.mc-start')
  assert.equal((await fetch(url, { headers })).status, 401)
  await denied(c, 'list_books')
  assert.equal(s.db.prepare('SELECT digest FROM mcp_grants WHERE id=?').get(init.id).digest, null)
  await click('#close')
  await click('#menu')
  await click('[data-open=account]')
  await click('[data-open=mcp]')
  await wait('.mc-start')
  await fits()
  assert.deepEqual(errors, [])
  console.log('Mobile UI, downgrade, book reassignment, immediate revocation, no JS errors OK')
  await changes({
    s,
    root,
    origin,
    page,
    click,
    wait,
    snap,
    fits,
    connect,
    ok,
    call,
    denied,
    post,
    list,
    book,
    bid,
    other,
    grant,
    errors,
  })
}
try {
  await instance.start()
  await run()
} finally {
  for (const c of clients) await c.close().catch(() => {})
  await browser?.close()
  s.db.close()
  await instance.dispose()
}
