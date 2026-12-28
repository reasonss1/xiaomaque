import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { store, hash, InputError } from '../store.mjs'
import { snapshot, treeForBook, installOutline } from '../outline.mjs'

const node = (i, parent, doc, book = 1) => ({
  book_id: book,
  node_id: 'node' + i,
  parent_id: parent ? 'node' + parent : null,
  doc_id: doc,
  type: doc === null ? 'TITLE' : 'DOC',
  order: i * 10,
  title: '示例 / ' + i,
})
const encode = (nodes) => Buffer.from(JSON.stringify({ format: 'yuque-tree-v1', nodes }))
function make(t) {
  const dir = mkdtempSync(join(tmpdir(), 'xiaomaque-tree-'))
  const s = store(dir, 'test')
  t.after(() => {
    s.db.close()
    rmSync(dir, { recursive: true })
  })
  return s
}
function add(s, doc, book) {
  s.save({
    origin: '测试',
    external: 'file:' + hash('yuque-exporter\0doc\0' + doc),
    book: 'B' + book,
    title: '模拟文档',
    plain: 'sample',
    body: '<p>sample</p>',
    source: 'sample',
  })
}
test('目录顺序、父文档和后续补入的正文', (t) => {
  const s = make(t)
  const nodes = [node(1, null, null), node(2, 1, 2), node(3, 2, 3), node(4, null, 4, 2)]
  for (let i = 5; i <= 1500; i++) nodes.push(node(i, 1, i))
  add(s, 2, 1)
  add(s, 4, 2)
  const index = encode(nodes.reverse())
  assert(index.length > 128 * 1024)
  const stats = installOutline(s, index)
  assert.deepEqual(stats, { nodes: 1500, books: 2, docs: 1499, matched: 2, unmatched: 1497 })
  assert.equal(s.list({ q: '示例' }).total, 0)
  add(s, 3, 1)
  assert.equal(snapshot(s).stats.matched, 3)
  assert.deepEqual(snapshot(s).trails.get(3), ['示例 / 1', '示例 / 2'])
  assert.deepEqual(
    treeForBook(s, 'B1').nodes.map((r) => r.order),
    [10, 20, 30]
  )
})
test('无效、重复、跨库或循环索引不改变原目录、正文或整理', (t) => {
  const s = make(t)
  add(s, 1, 1)
  add(s, 2, 2)
  s.db.prepare("UPDATE docs SET project='demo',memo='测试',flag=1").run()
  const records = () => s.db.prepare('SELECT * FROM docs ORDER BY id').all()
  const original = records()
  const a = node(1, null, 1),
    b = node(2, null, 2, 2)
  assert.equal(installOutline(s, encode([a, b])).matched, 2)
  const before = s.get('yuque-outline-v1')
  const invalid = [
    [a, { ...b, parent_id: 'node1' }],
    [{ ...a, parent_id: 'node9' }],
    [{ ...a, parent_id: 'node1' }],
    [a, { ...b, book_id: 1 }],
    [a, { ...b, node_id: 'node1' }],
    [a, { ...b, doc_id: 1 }],
    [a, { ...b, order: -1 }],
    [{ ...a, doc_id: 999 }],
    [{ ...a, title: '\u0000' }],
    [{ ...a, order: 1.1 }],
    [{ ...a, extra: 1 }],
    [{ ...a, parent_id: 'node3' }, node(3, 1, null)],
  ]
  for (const nodes of invalid) assert.throws(() => installOutline(s, encode(nodes)), InputError)
  assert.equal(s.get('yuque-outline-v1'), before)
  assert.deepEqual(original, records())
})
