import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { hash, store } from '../store.mjs'
import { installOutline } from '../outline.mjs'
import { addEdition } from '../writing.mjs'
import { createInstance } from './instance.mjs'

test('owner library controls preserve notes, limit MCP by destination and survive re-import and restart', async (t) => {
  const instance = await createInstance()
  const { origin, root, dir } = instance
  const pass = instance.setup()
  const s = store(join(dir, 'data'), 'testing')
  const clients = []
  t.after(async () => {
    for (const c of clients) await c.close()
    s.db.close()
    await instance.dispose()
  })
  const headers = { Origin: origin, 'X-Library': '1', 'Content-Type': 'application/json' }
  const post = (path, data) =>
    fetch(root + 'api/' + path, { headers, method: 'POST', body: JSON.stringify(data) })
  async function get(path) {
    const r = await fetch(root + 'api/' + path, { headers })
    assert(r.ok, path + ' ' + r.status)
    return r.json()
  }
  async function save(path, data) {
    const r = await post(path, data)
    const value = await r.json()
    assert(r.ok, path + ' ' + value.error)
    return value
  }
  async function start() {
    await instance.start()
    delete headers.Cookie
    assert.equal((await post('books', { name: '禁止匿名' })).status, 401)
    const r = await post('login', { pass })
    headers.Cookie = r.headers.get('set-cookie').split(';')[0]
  }
  const a = '研究笔记',
    b = '工程资料'
  const fixture = {
    book: a,
    origin: 'file',
    folder: '测试',
    title: '项目共识',
    body: '原始正文',
    plain: '原始正文',
    source: '原始正文',
    revision: 'v1',
  }
  const external = (n) => 'file:' + hash('yuque-exporter\0doc\0' + n)
  s.save({ ...fixture, external: external(1) })
  s.save({ ...fixture, title: '子笔记', external: external(2) })
  s.save({ ...fixture, book: b, external: external(3) })
  const image = s.asset(Buffer.from('example'), 'image/png', 'image.png')
  const body = '<p>修改记录</p><img src="/library/api/media/' + image + '">'
  addEdition(s, 1, 'manual', { source: '修改记录', body, plain: '修改记录', attention: '' })
  s.db.exec("UPDATE docs SET memo='私有备注',project='test',flag=1 WHERE id=1")
  installOutline(
    s,
    Buffer.from(
      JSON.stringify({
        format: 'yuque-tree-v1',
        nodes: [1, 2, 3].map((id) => ({
          book_id: id === 3 ? 2 : 1,
          node_id: 'node' + id,
          parent_id: id === 2 ? 'node1' : null,
          doc_id: id,
          type: 'DOC',
          order: id,
          title: id === 2 ? '子笔记' : '项目共识',
        })),
      })
    )
  )
  await start()
  const summary = () => get('overview')
  const active = async (book) => (await summary()).books.find((row) => row.book === book)
  async function client(book) {
    const { key } = await save('mcp/keys', {
      name: '测试授权',
      books: [(await active(book)).scope],
      days: 7,
      search: true,
      read: true,
      createBook: true,
      createDoc: true,
    })
    const client = new Client({ name: 'book-test', version: '1' })
    clients.push(client)
    await client.connect(
      new StreamableHTTPClientTransport(new URL(root + 'mcp'), {
        requestInit: { headers: { Authorization: 'Bearer ' + key } },
      })
    )
    return async (name, args = {}) => client.callTool({ name: 'library_' + name, arguments: args })
  }
  const from = await client(a)
  const to = await client(b)
  const doc = await get('notes/1')
  const route = 'notes/1/move'
  const dest = await active(b)
  const target = {
    version: doc.version,
    arrangement: doc.arrangement,
    book: b,
    access: dest.access,
    folder: '测试',
  }
  const read = (fn) => fn('get_doc', { doc_id: 1 })
  assert(!(await read(from)).isError)
  assert((await read(to)).isError)
  assert.equal((await post(route, target)).status, 400)
  assert.equal((await post(route, { ...target, folder: '../子目录' })).status, 400)
  assert.equal((await post(route, { ...target, folder: '新目录', access: 'old' })).status, 400)
  assert.equal((await post(route, { ...target, folder: '新目录', version: 'old' })).status, 400)
  assert.equal((await get('notes/1')).book, a)
  const result = await save(route, { ...target, folder: '研发 / 项目' })
  assert.equal(result.id, 1)
  assert.equal((await post(route, { ...target, folder: '再移动' })).status, 400)
  assert.equal((await post('notes/1/write', { version: doc.version, source: '旧编辑' })).status, 409)
  const moved = await get('notes/1')
  for (const k of ['id', 'memo', 'project', 'flag', 'edition', 'body', 'source'])
    assert.equal(moved[k], doc[k], k)
  assert.equal(moved.book, b)
  assert.equal(moved.folder, '研发 / 项目')
  assert.equal((await get('notes/1/history')).rows.length, 2)
  assert.equal((await fetch(root + 'api/media/' + image, { headers })).status, 200)
  assert.equal((await active(a)).n, 1)
  assert.equal((await active(b)).n, 2)
  const tree = (book) => get('tree?' + new URLSearchParams({ book }))
  assert(!(await tree(a)).nodes.some((n) => n.id === 1))
  assert((await tree(a)).nodes.some((n) => n.id === 2))
  assert((await tree(b)).nodes.some((n) => n.id === 1))
  assert((await read(from)).isError)
  assert.equal((await read(to)).structuredContent.book_id, dest.scope)
  assert.equal((await from('search', { query: '修改记录' })).structuredContent.items.length, 0)
  assert.equal((await post('books', { name: '  ' })).status, 400)
  assert.equal((await post('books', { name: b })).status, 400)
  await save('books', { name: ' 新库 ' })
  assert.equal((await active('新库')).n, 0)
  assert.equal((await from('list_books')).structuredContent.books.length, 1)
  for (let i = 0; i < 3; i++) await save('books/visit', { book: b })
  await save('books/pin', { book: b, pinned: true })
  assert.equal((await post('books/trash', { book: b, count: 2, confirm: a })).status, 400)
  assert.equal((await post('books/trash', { book: b, count: 1, confirm: b })).status, 400)
  await save('books/trash', { book: b, count: 2, confirm: b })
  assert.equal((await summary()).total, 1)
  assert.equal((await summary()).flagged, 0)
  assert.equal((await summary()).linked.length, 0)
  assert.equal(await active(b), undefined)
  assert.equal((await get('notes?q=' + encodeURIComponent('修改记录'))).total, 0)
  assert.equal((await fetch(root + 'api/notes/1', { headers })).status, 404)
  assert(!(await fetch(root + 'api/notes/1/history', { headers })).ok)
  assert.deepEqual(await tree(b), { rows: [], nodes: [] })
  assert.equal((await post('books', { name: b })).status, 400)
  assert((await to('create_book', { name: b })).isError)
  assert((await read(to)).isError)
  assert.equal((await to('list_books')).structuredContent.books.length, 0)
  assert.throws(() => s.save({ ...fixture, external: external(1) }), /回收站/)
  const deleted = (await summary()).trash[0]
  await save('books/restore', { book: b, access: deleted.access, trashed: deleted.trashed })
  assert(!(await read(to)).isError)
  assert((await read(from)).isError)
  assert(s.unchanged({ ...fixture, external: external(1) }))
  s.save({ ...fixture, external: external(1), revision: 'v2', source: '再次导入' })
  await instance.stop()
  await start()
  assert.equal((await get('notes/1')).book, b)
  assert.equal((await get('notes/1')).source, '修改记录')
  assert.equal((await active(b)).pinned, 1)
  assert.equal((await active(b)).visits, 3)
  assert.equal((await active('新库')).n, 0)
})
