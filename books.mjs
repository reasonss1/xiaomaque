import { z } from 'zod'
import { hash, iso, InputError } from './store.mjs'
import { visibleNote } from './writing.mjs'

const name = z.string().min(1).max(512)
const create = z.strictObject({
  name: name
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u),
})
const book = z.strictObject({ book: name })
const move = z.strictObject({
  version: z.string(),
  arrangement: z.int().nonnegative(),
  book: name,
  access: z.string(),
  folder: z.string().max(2048),
})
function parse(schema, value) {
  const result = schema.safeParse(value)
  if (!result.success) throw new InputError('请检查知识库名称和操作内容。')
  return result.data
}
const changed = '笔记、知识库或授权已变化，请刷新后重新确认。'
function ensure(condition, message = changed) {
  if (!condition) throw new InputError(message)
}

// Preserve a trashed book's identity and grants, but exclude it from every active view.
// The access stamp ties the move or restore prompt to the set of current clients.
function grants(db) {
  const map = new Map()
  for (const row of db
    .prepare('SELECT id,revision,books FROM mcp_grants WHERE revoked IS NULL AND expires>? ORDER BY id')
    .all(Date.now())) {
    for (const scope of JSON.parse(row.books)) {
      if (!map.has(scope)) map.set(scope, [])
      map.get(scope).push([row.id, row.revision])
    }
  }
  return (book) => {
    const scope = hash('book\0' + book)
    const clients = map.get(scope) || []
    return { scope, clients: clients.length, access: hash(JSON.stringify([scope, clients])) }
  }
}
export function bookOverview(s, books) {
  const access = grants(s.db)
  const trash = s.db
    .prepare('SELECT book,n,trashed FROM book_catalog WHERE trashed IS NOT NULL ORDER BY trashed DESC')
    .all()
  for (const b of [...books, ...trash]) Object.assign(b, access(b.book))
  return { trash, bookRevision: Number(s.get('bookRevision') || 0) }
}

export function installBooks(api, s, work) {
  const { db } = s
  const available = (book) =>
    db
      .prepare(
        `SELECT 1 FROM active_notes WHERE book=?
      UNION ALL SELECT 1 FROM local_books b LEFT JOIN book_state p ON p.book=b.book
      WHERE b.book=? AND p.trashed IS NULL LIMIT 1`
      )
      .get(book, book)
  function change(run) {
    ensure(!work.busy(), '正在导入笔记，请等导入结束后再操作。')
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      s.put('bookRevision', String(Number(s.get('bookRevision') || 0) + 1))
      db.exec('COMMIT')
      return result
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  api.post('/books', (req, res) => {
    const book = parse(create, req.body).name.normalize('NFC')
    res.json(
      change(() => {
        const prior = db.prepare('SELECT trashed FROM book_catalog WHERE book=?').get(book)
        ensure(!prior, prior?.trashed ? '同名知识库在回收站中，请先恢复。' : '已有同名知识库，请换一个名称。')
        ensure(!grants(db)(book).clients, '仍有 AI 密钥关联此库名，请换一个名称或先调整授权。')
        db.prepare('INSERT INTO local_books(book,created) VALUES(?,?)').run(book, iso())
        return { book }
      })
    )
  })
  api.post('/books/visit', (req, res) => {
    const data = parse(book, req.body)
    ensure(available(data.book))
    res.json(
      db
        .prepare(
          `INSERT INTO book_state(book,visits) VALUES(?,1)
      ON CONFLICT(book) DO UPDATE SET visits=visits+1 RETURNING visits`
        )
        .get(data.book)
    )
  })
  api.post('/books/pin', (req, res) => {
    const data = parse(book.extend({ pinned: z.boolean() }), req.body)
    ensure(available(data.book))
    db.prepare(
      `INSERT INTO book_state(book,pinned) VALUES(?,?)
      ON CONFLICT(book) DO UPDATE SET pinned=excluded.pinned`
    ).run(data.book, +data.pinned)
    res.json({ ok: true })
  })
  api.post('/books/trash', (req, res) => {
    const data = parse(book.extend({ count: z.int().nonnegative(), confirm: z.string() }), req.body)
    res.json(
      change(() => {
        const current = db
          .prepare('SELECT * FROM book_catalog WHERE book=? AND trashed IS NULL')
          .get(data.book)
        ensure(current && current.n === data.count)
        ensure(data.confirm === current.book, '请输入正确的知识库名称。')
        db.prepare(
          `INSERT INTO book_state(book,trashed) VALUES(?,?)
        ON CONFLICT(book) DO UPDATE SET trashed=excluded.trashed`
        ).run(data.book, iso())
        return { ok: true }
      })
    )
  })
  api.post('/books/restore', (req, res) => {
    const data = parse(book.extend({ trashed: z.string(), access: z.string() }), req.body)
    res.json(
      change(() => {
        ensure(grants(db)(data.book).access === data.access)
        ensure(
          db
            .prepare('UPDATE book_state SET trashed=NULL WHERE book=? AND trashed=?')
            .run(data.book, data.trashed).changes
        )
        return { book: data.book }
      })
    )
  })
  api.post('/notes/:id/move', (req, res) => {
    const data = parse(move, req.body)
    res.json(
      change(() => {
        const d = visibleNote(s, req.params.id)
        ensure(d && d.version === data.version && d.arrangement === data.arrangement)
        ensure(available(data.book) && data.access === grants(db)(data.book).access)
        const levels = data.folder.trim() ? data.folder.split('/').map((v) => v.trim()) : []
        if (data.folder !== d.folder)
          ensure(
            levels.length <= 16 &&
              levels.every(
                (v) => v && v.length <= 100 && v !== '.' && v !== '..' && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(v)
              ),
            '目录最多 16 级，各级用 / 分隔，名称不能为空。'
          )
        const folder = data.folder === d.folder ? d.folder : levels.join(' / ')
        ensure(d.book !== data.book || folder !== d.folder, '笔记已在这个位置。')
        ensure(
          !db
            .prepare('SELECT 1 FROM library_docs WHERE book=? AND folder=? AND title=? AND id<>?')
            .get(data.book, folder, d.title, d.id),
          '目标目录已有同名笔记，请换一个目录。'
        )
        if (d.book !== data.book) {
          // Keep the source book even when its last imported document is moved.
          db.prepare('INSERT OR IGNORE INTO local_books(book,created) VALUES(?,?)').run(d.book, iso())
          db.prepare('INSERT OR REPLACE INTO doc_location(doc,book) VALUES(?,?)').run(d.id, data.book)
        }
        const layout = db.prepare('SELECT title,tags FROM doc_layout WHERE event=?').get(d.arrangement)
        db.prepare('INSERT INTO doc_layout(doc,title,folder,tags,saved) VALUES(?,?,?,?,?)').run(
          d.id,
          layout?.title ?? null,
          folder,
          layout?.tags ?? null,
          iso()
        )
        return { id: d.id, book: data.book, folder }
      })
    )
  })
}
