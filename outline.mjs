import { hash, InputError } from './store.mjs'

const key = 'yuque-outline-v1'
const fields = ['book_id', 'node_id', 'parent_id', 'doc_id', 'type', 'order', 'title']
const exact = (v, names) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === names.length &&
  names.every((f) => Object.hasOwn(v, f))
const id = (v) => Number.isSafeInteger(v) && v > 0
const nodeId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v)
function must(ok, reason) {
  if (!ok) throw new InputError(reason)
}

function parseOutline(buffer) {
  must(buffer?.length > 0 && buffer.length <= 2097152, '目录索引须为非空的 UTF-8 JSON，最大 2 MiB。')
  let raw
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
  } catch {
    throw new InputError('目录索引不是有效的 UTF-8 JSON。')
  }
  must(
    exact(raw, ['format', 'nodes']) &&
      raw.format === 'yuque-tree-v1' &&
      Array.isArray(raw.nodes) &&
      raw.nodes.length > 0 &&
      raw.nodes.length <= 10000,
    '请使用 yuque-tree-v1 完整目录快照，最多 10000 个节点。'
  )
  const nodes = new Map(),
    docs = new Set()
  for (const r of raw.nodes) {
    must(
      exact(r, fields) &&
        id(r.book_id) &&
        nodeId(r.node_id) &&
        (r.parent_id === null || nodeId(r.parent_id)) &&
        typeof r.title === 'string' &&
        r.title.trim() &&
        r.title.length <= 512 &&
        !/[\x00-\x1f\x7f-\x9f]/.test(r.title) &&
        Number.isSafeInteger(r.order) &&
        r.order >= 0 &&
        ((r.type === 'TITLE' && r.doc_id === null) || (r.type === 'DOC' && id(r.doc_id))),
      '目录节点字段、编号或类型无效。'
    )
    must(!nodes.has(r.node_id), '目录节点 ID 重复。')
    let external = null
    if (r.type === 'DOC') {
      must(!docs.has(r.doc_id), '目录中同一文档出现多次。')
      docs.add(r.doc_id)
      external = 'file:' + hash('yuque-exporter\0doc\0' + r.doc_id)
    }
    nodes.set(r.node_id, {
      key: r.node_id,
      parent: r.parent_id,
      repo: r.book_id,
      order: r.order,
      title: r.title,
      external,
    })
  }
  for (const row of nodes.values()) {
    const seen = new Set([row.key])
    let current = row
    while (current.parent !== null) {
      must(!seen.has(current.parent), '目录中存在循环引用。')
      seen.add(current.parent)
      must(seen.size <= 64, '索引层级超过 64 层。')
      current = nodes.get(current.parent)
      must(current && current.repo === row.repo, '索引存在缺失的父节点或跨知识库引用。')
    }
  }
  return [...nodes.values()]
}

// Only the exact exporter identity may supply a local note. Re-evaluate after
// imports. A conflicting book mapping never reassigns a note to a different book.
function resolve(s, nodes, strict) {
  const byKey = new Map(nodes.map((r) => [r.key, r]))
  const matches = new Map(),
    books = new Map(),
    repos = new Map(),
    unsafe = new Set()
  const docs = new Map(
    s.db
      .prepare("SELECT external,id,book FROM docs WHERE external LIKE 'file:%'")
      .all()
      .map((d) => [d.external, d])
  )
  let wanted = 0
  for (const r of nodes) {
    if (!r.external) continue
    wanted++
    const d = docs.get(r.external)
    if (!d) continue
    if (books.has(r.repo) && books.get(r.repo) !== d.book) unsafe.add(r.repo)
    if (repos.has(d.book) && repos.get(d.book) !== r.repo) {
      unsafe.add(r.repo)
      unsafe.add(repos.get(d.book))
    }
    books.set(r.repo, d.book)
    repos.set(d.book, r.repo)
    matches.set(r.key, d.id)
  }
  if (strict) {
    must(!unsafe.size, '索引的知识库与已入库文档归属冲突，原目录未改动。')
    must(matches.size, '没有匹配到已有笔记，请核对 doc_id。')
  }
  const outlines = new Map(),
    trails = new Map(),
    bookOrder = new Map()
  for (const r of nodes) {
    if (books.has(r.repo) && !unsafe.has(r.repo) && !bookOrder.has(books.get(r.repo)))
      bookOrder.set(books.get(r.repo), bookOrder.size)
  }
  for (const r of nodes) {
    if (!books.has(r.repo) || unsafe.has(r.repo)) continue
    const id = matches.get(r.key)
    if (r.external && !id) continue
    // Unmatched DOC nodes are omitted. Visible children use the nearest
    // available ancestor, never a fabricated document.
    const ancestors = []
    for (let p = r.parent; p !== null; p = byKey.get(p).parent) {
      const branch = byKey.get(p)
      if (!branch.external || matches.has(p)) ancestors.push(branch)
    }
    const bk = books.get(r.repo)
    if (!outlines.has(bk)) outlines.set(bk, [])
    outlines
      .get(bk)
      .push({ key: r.key, parent: ancestors[0]?.key ?? null, id: id ?? null, name: r.title, order: r.order })
    if (id)
      trails.set(
        id,
        ancestors.reverse().map((a) => a.title)
      )
  }
  for (const rows of outlines.values()) rows.sort((a, b) => a.order - b.order)
  return {
    outlines,
    trails,
    bookOrder,
    stats: {
      nodes: nodes.length,
      books: outlines.size,
      docs: wanted,
      matched: trails.size,
      unmatched: wanted - trails.size,
    },
  }
}

// Project local changes onto the in-memory tree only. Keep a moved parent's
// old node as a directory for its children. No imported IDs or edges are rewritten.
function applyLayout(s, tree) {
  for (const [book, nodes] of tree.outlines) {
    const local = s.db
      .prepare(
        `SELECT id,title,folder,moved,renamed,origin FROM library_docs
    WHERE book=? AND (moved OR renamed OR origin IN ('MCP 新建','私库新建')) ORDER BY id`
      )
      .all(book)
    if (!local.length) continue
    const overrides = new Map(local.map((r) => [r.id, r]))
    const parents = new Set(nodes.map((r) => r.parent))
    const kept = []
    for (const n of nodes) {
      const row = overrides.get(n.id)
      if (row?.moved) {
        if (parents.has(n.key)) kept.push({ ...n, id: null })
        continue
      }
      if (row?.renamed) n.name = row.title
      overrides.delete(n.id)
      kept.push(n)
    }
    const byKey = new Map(kept.map((n) => [n.key, n]))
    for (const node of kept) {
      if (!node.id) continue
      const trail = []
      for (let p = node.parent; p !== null; p = byKey.get(p).parent) trail.unshift(byKey.get(p).name)
      tree.trails.set(node.id, trail)
    }
    const created = new Map()
    for (const row of overrides.values()) {
      // Unindexed imported notes still use the existing path tree.
      if (!row.moved && !['MCP 新建', '私库新建'].includes(row.origin)) continue
      const trail = row.folder ? row.folder.split(' / ') : []
      let parent = null
      for (const name of trail) {
        const ref = JSON.stringify([parent, name])
        if (created.has(ref)) {
          parent = created.get(ref)
          continue
        }
        const possible = kept.filter((n) => n.parent === parent && n.name === name && n.id === null)
        if (possible.length === 1) parent = possible[0].key
        else {
          const key = 'local:f:' + kept.length
          kept.push({ key, parent, name, id: null })
          parent = key
        }
        created.set(ref, parent)
      }
      kept.push({ key: 'local:d:' + row.id, parent, name: row.title, id: row.id })
      tree.trails.set(row.id, trail)
    }
    tree.outlines.set(book, kept)
  }
}
const cache = new WeakMap()
export function snapshot(s) {
  const revision = s.db.prepare('SELECT total_changes() AS n').get().n
  const existing = cache.get(s)
  if (existing?.revision === revision) return existing.value
  const data = s.get(key)
  const value = data ? resolve(s, JSON.parse(data), false) : null
  if (value) applyLayout(s, value)
  cache.set(s, { revision, value })
  return value
}
export function installOutline(s, buffer) {
  const nodes = parseOutline(buffer)
  const { stats } = resolve(s, nodes, true)
  // One atomic setting, separate from documents, media and the search fields.
  s.put(key, JSON.stringify(nodes))
  return stats
}
export function treeForBook(s, book) {
  must(typeof book === 'string' && book.length > 0 && book.length <= 512, '请先选择知识库。')
  const rows = s.db
    .prepare('SELECT id,title,folder,flag,attention FROM library_docs WHERE book=? ORDER BY id')
    .all(book)
  return { rows, nodes: snapshot(s)?.outlines.get(book) || [] }
}
