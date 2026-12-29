import assert from 'node:assert/strict'
import { hash } from '../store.mjs'

export async function changes({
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
}) {
  const api = async (path) => (await page.request.get(root + 'api/' + path)).json()
  const headers = { Origin: origin, 'X-Library': '1' }
  const save = async (path, data) => page.request.post(root + 'api/' + path, { headers, data })
  const scoped = async (rights) => {
    const response = await post('', { ...grant, days: 7, read: false, search: false, ...rights })
    assert.equal(response.status(), 201)
    const { key } = await response.json()
    return connect(key)
  }
  const names = async (c) => (await c.listTools()).tools.map((t) => t.name)
  assert.equal((await post('', { ...grant, days: 7, editDoc: true, read: false })).status(), 400)
  await click('#newMcpKey')
  await page.fill('#mcName', '新库助手')
  for (const field of ['mcCreateBook', 'mcEditDoc', 'mcCreateDoc', 'mcOrganize'])
    assert(!(await page.isChecked('#' + field)))
  assert(await page.isDisabled('#mcEditDoc'))
  await click('#mcCreateBook')
  assert(!(await page.isDisabled('#mcSave')))
  await click('#mcCreateDoc')
  await click('#mcRead')
  await click('#mcEditDoc')
  await click('#mcOrganize')
  await fits()
  await snap('grant-write-mobile')
  page.once('dialog', (d) => d.accept())
  await click('#mcSave')
  await wait('#mcOnce')
  const ai = await connect(await page.inputValue('#mcOnce'))
  await click('[data-back]')
  await wait('[data-edit]')
  const tools = (await ai.listTools()).tools
  assert.equal(tools.length, 10)
  assert.equal(tools.filter((t) => !t.annotations.readOnlyHint).length, 4)
  assert.equal((await ok(ai, 'list_books')).books.length, 0)
  const original = await scoped({ read: true })
  const create = await scoped({ createDoc: true })
  const arrange = await scoped({ organize: true })
  const updater = await scoped({ read: true, editDoc: true })
  assert.equal((await names(create)).length, 4)
  assert.equal((await names(arrange)).length, 4)
  assert.equal((await names(updater)).length, 7)
  await denied(original, 'create_book', { name: '不可新建' })
  await denied(ai, 'create_book', { name: book })
  const created = await ok(ai, 'create_book', { name: '空白测试库' })
  assert.equal(s.stats().books.find((b) => b.book === created.name).n, 0)
  assert.deepEqual((await ok(ai, 'list_books')).books, [created])
  assert.equal((await ok(original, 'list_books')).books.length, 1)
  const note = {
    book_id: created.book_id,
    title: '新建示例',
    markdown: '# 测试\n\n自动整理 🚀',
    folders: ['初稿', '验证'],
  }
  await denied(original, 'create_doc', note)
  await denied(create, 'create_doc', note)
  await denied(ai, 'create_doc', { ...note, book_id: bid })
  const added = await ok(ai, 'create_doc', note)
  await denied(ai, 'create_doc', note)
  assert.equal((await ok(ai, 'get_doc', { doc_id: added.doc_id })).text, note.markdown)
  assert.equal((await api('notes/' + added.doc_id)).folder, '初稿 / 验证')
  assert.equal((await api('overview')).books.find((b) => b.book === created.name).n, 1)
  const target = (d) => ({ doc_id: d.doc_id, version: d.version })
  await denied(ai, 'update_doc', {
    ...target(added),
    mode: 'replace_all',
    markdown: '[指向接口](/library/api/media/example)',
  })
  const append = { ...target(added), mode: 'append', markdown: '\n\n附加内容' }
  const race = await Promise.all([call(ai, 'update_doc', append), call(ai, 'update_doc', append)])
  assert.equal(race.filter((r) => !r.isError).length, 1)
  await denied(ai, 'update_doc', append)
  const edited = await ok(ai, 'get_doc', { doc_id: added.doc_id })
  assert.equal(edited.text, note.markdown + append.markdown)
  const partial = await ok(ai, 'update_doc', {
    ...target(edited),
    mode: 'replace_text',
    old_text: '附加内容',
    markdown: '更新文字',
  })
  assert.equal((await ok(ai, 'get_doc', { doc_id: added.doc_id })).text, note.markdown + '\n\n更新文字')
  const long = '这是合成文本。\n\n'.repeat(3000)
  const replaced = await ok(ai, 'update_doc', { ...target(partial), mode: 'replace_all', markdown: long })
  assert.equal((await ok(ai, 'get_doc', { doc_id: added.doc_id })).text, long.slice(0, 8000))
  await denied(ai, 'update_doc', {
    ...target(replaced),
    mode: 'replace_text',
    old_text: '合成文本',
    markdown: '不唯一',
  })
  const h = await api('notes/' + added.doc_id + '/history')
  assert.equal(h.rows.filter((v) => v.kind === 'mcp').length, 3)
  assert((await save('notes/' + added.doc_id + '/restore', { target: 'source', version: h.version })).ok())
  assert.equal((await ok(ai, 'get_doc', { doc_id: added.doc_id })).text, note.markdown)
  await denied(ai, 'update_doc', { ...target(replaced), mode: 'append', markdown: '旧版本' })
  const organized = await ok(ai, 'organize_doc', {
    ...target(await ok(ai, 'get_doc', { doc_id: added.doc_id })),
    title: '新标题',
    folders: ['多级', '文件夹'],
    tags: ['标签示例'],
  })
  assert.equal(organized.folder, '多级 / 文件夹')
  assert.equal((await api('notes?q=' + encodeURIComponent('标签示例'))).total, 1)
  await denied(ai, 'organize_doc', { ...target(organized), book_id: other, folders: [] })
  await denied(arrange, 'organize_doc', { ...target(organized), title: '跨库' })
  await denied(updater, 'update_doc', { ...target(organized), mode: 'replace_all', markdown: '跨库' })
  console.log(
    'Empty personal book, limited grants, concurrent writes, 3 edit modes, history, large Markdown, tags and scopes OK'
  )
  const doc = await ok(create, 'create_doc', { ...note, book_id: bid })
  await denied(create, 'get_doc', { doc_id: doc.doc_id })
  await denied(create, 'update_doc', { ...target(doc), mode: 'append', markdown: '额外内容' })
  await denied(create, 'create_book', { name: '额外知识库' })
  const asset = s.asset(Buffer.from('example'), 'image/png', 'test.png')
  const image = '![图](test.png)'
  const ext = (n) => 'file:' + hash('yuque-exporter\0doc\0' + n)
  const fixture = {
    external: ext(1001),
    origin: '语雀导出',
    title: '示例父文档',
    book,
    body: '<p><img src="/library/api/media/' + asset + '"></p>',
    source: image,
    plain: '示例',
  }
  s.save(fixture)
  s.save({
    ...fixture,
    title: '子文档',
    external: ext(1002),
    plain: '子节点',
    source: '子节点',
    body: '<p>子节点</p>',
  })
  const nodes = [
    { node_id: 'n1', parent_id: null, doc_id: 1001, title: fixture.title, type: 'DOC' },
    { node_id: 'n2', parent_id: 'n1', doc_id: 1002, title: '子文档', type: 'DOC' },
    { node_id: 'n3', parent_id: null, doc_id: null, title: '新目录', type: 'TITLE' },
  ].map((d, i) => ({ ...d, book_id: 1, order: i }))
  const index = Buffer.from(JSON.stringify({ format: 'yuque-tree-v1', nodes }))
  const install = async () =>
    assert(
      (
        await page.request.post(root + 'api/tree', {
          headers,
          multipart: { index: { name: 'tree.json', mimeType: 'application/json', buffer: index } },
        })
      ).ok()
    )
  await install()
  const oldIndex = s.get('yuque-outline-v1')
  const parent = async (c) => (await ok(c, 'list_docs')).items.find((d) => d.title === fixture.title)
  const old = await parent(updater)
  await denied(updater, 'update_doc', { ...target(old), mode: 'replace_all', markdown: '会移除原图' })
  await ok(updater, 'update_doc', { ...target(old), mode: 'append', markdown: '\n\n修改内容' })
  const before = await parent(arrange)
  await denied(arrange, 'get_doc', { doc_id: before.doc_id })
  await denied(arrange, 'update_doc', { ...target(before), mode: 'append', markdown: '越权' })
  const moved = await ok(arrange, 'organize_doc', {
    ...target(before),
    title: '已整理',
    folders: ['新目录', '第三级'],
    tags: ['归档'],
  })
  await denied(arrange, 'organize_doc', { ...target(before), title: '版本过期' })
  const tree = () => api('tree?book=' + encodeURIComponent(book))
  const snapshot = await tree()
  assert.equal(snapshot.nodes.filter((n) => n.id === before.doc_id).length, 1)
  const dest = snapshot.nodes.find((n) => n.id === before.doc_id)
  assert.equal(snapshot.nodes.find((n) => n.key === dest.parent).parent, 'n3')
  assert.equal(snapshot.nodes.find((n) => n.key === 'n2').parent, 'n1')
  assert.equal(snapshot.nodes.find((n) => n.key === 'n1').id, null)
  assert.equal(s.get('yuque-outline-v1'), oldIndex)
  const baseline = s.db.prepare('SELECT title,folder,source FROM docs WHERE id=?').get(moved.doc_id)
  assert.equal(baseline.source, image)
  assert.equal(baseline.title, fixture.title)
  s.save({ ...fixture, title: '重新导入来源', source: image + '\n\n新来源' })
  await install()
  const path = 'notes/' + moved.doc_id
  const result = await api(path)
  assert.equal(result.title, '已整理')
  assert(result.body.includes(asset))
  assert.equal(result.source, image + '\n\n修改内容')
  assert.deepEqual(result.trail, ['新目录', '第三级'])
  assert.equal((await save(path + '/layout/reset', { arrangement: result.arrangement + 1 })).status(), 409)
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.reload()
  await wait('#sidebar')
  await click('[data-open=account]')
  await click('[data-open=mcp]')
  await wait('#mcActivity')
  await click('#mcActivity summary')
  await wait('.mc-event')
  await fits()
  await click('#close')
  await page.fill('#search', '已整理')
  await wait('#notes .card[data-id="' + moved.doc_id + '"]')
  await click('#notes .card[data-id="' + moved.doc_id + '"]')
  await click('#cancelNote')
  await wait('#reader .tags')
  await click('[data-open=edit]')
  await wait('#resetLayout')
  page.once('dialog', (d) => d.accept())
  await click('#resetLayout')
  await page.locator('#modal').waitFor({ state: 'hidden' })
  const reset = await api(path)
  assert.equal(reset.title, '重新导入来源')
  assert.equal(reset.arranged, 0)
  assert.equal((await tree()).nodes.find((n) => n.key === 'n1').id, moved.doc_id)
  assert.equal(reset.source, result.source)
  const admin = await list()
  const k = admin.keys.find((k) => k.name === '新库助手')
  assert.equal(k.books.length, 1)
  assert.equal(k.revision, 2)
  const editResponse = await post('/' + k.id + '/edit', { ...grant, revision: k.revision, books: k.books })
  assert.equal(editResponse.status(), 200)
  await denied(ai, 'create_doc', { ...note, title: '不得再次创建' })
  await denied(ai, 'organize_doc', { ...target(organized), title: '已降权' })
  assert.equal((await names(ai)).length, 6)
  assert.deepEqual(errors, [])
  console.log(
    'Image preservation, precise tree overlays, parent move, reimport, UI reset, activity and write downgrade OK'
  )
}
