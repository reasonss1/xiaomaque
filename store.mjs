import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, existsSync, renameSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import Iron from '@hapi/iron'

export const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')
export const iso = () => new Date().toISOString()
export class InputError extends Error {}
export const checkSpace = (dir) => {
  const s = statfsSync(dir)
  if (s.bavail * s.bsize < 2 * 1024 ** 3) throw new InputError('可用磁盘空间不足，请腾出空间后继续导入。')
}
export function store(dir, key) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const name of ['media', 'tmp']) mkdirSync(join(dir, name), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'library.sqlite3'))
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS docs(
    id INTEGER PRIMARY KEY, external TEXT NOT NULL UNIQUE, origin TEXT NOT NULL, book TEXT NOT NULL, folder TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    plain TEXT NOT NULL, source TEXT NOT NULL, tags TEXT NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL, revision TEXT NOT NULL, modified TEXT NOT NULL, imported TEXT NOT NULL,
    flag INTEGER DEFAULT 0, project TEXT DEFAULT '', memo TEXT DEFAULT '', attention TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS doc_book ON docs(book,modified);
  CREATE INDEX IF NOT EXISTS doc_mod ON docs(modified DESC);
  CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, filename TEXT, mime TEXT);
  CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS requests(address TEXT PRIMARY KEY, id TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS writing_history(
    version INTEGER PRIMARY KEY, doc INTEGER NOT NULL REFERENCES docs(id),
    kind TEXT NOT NULL CHECK(kind IN ('manual','source','restore')), saved TEXT NOT NULL,
    source TEXT NOT NULL, body TEXT NOT NULL, plain TEXT NOT NULL, attention TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS history_doc ON writing_history(doc,version DESC);
  CREATE TABLE IF NOT EXISTS local_books(book TEXT PRIMARY KEY,created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS book_state(
    book TEXT PRIMARY KEY, pinned INTEGER NOT NULL DEFAULT 0, visits INTEGER NOT NULL DEFAULT 0, trashed TEXT
  );
  CREATE TABLE IF NOT EXISTS doc_location(
    doc INTEGER PRIMARY KEY REFERENCES docs(id), book TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS location_book ON doc_location(book);
  CREATE VIEW IF NOT EXISTS note_books AS
    SELECT id,book FROM docs WHERE NOT EXISTS (SELECT 1 FROM doc_location WHERE doc=docs.id)
    UNION ALL SELECT doc AS id,book FROM doc_location;
  CREATE VIEW IF NOT EXISTS book_catalog AS
    SELECT b.book,b.n,coalesce(p.pinned,0) AS pinned,coalesce(p.visits,0) AS visits,p.trashed
    FROM (SELECT book,count(id) AS n FROM
      (SELECT book,id FROM note_books UNION ALL SELECT book,NULL FROM local_books) GROUP BY book) b
    LEFT JOIN book_state p ON p.book=b.book;
  CREATE TABLE IF NOT EXISTS doc_layout(
    event INTEGER PRIMARY KEY,doc INTEGER NOT NULL REFERENCES docs(id),title TEXT,folder TEXT,tags TEXT,saved TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS layout_doc ON doc_layout(doc,event DESC);
  CREATE TABLE IF NOT EXISTS mcp_activity(
    id INTEGER PRIMARY KEY,client TEXT NOT NULL,action TEXT NOT NULL,book TEXT NOT NULL,
    doc INTEGER,edition INTEGER,created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS mcp_editions ON mcp_activity(edition) WHERE edition IS NOT NULL;
  CREATE VIEW IF NOT EXISTS reading_docs AS
   SELECT d.id,d.external,d.origin,d.book,d.folder,d.title,d.tags,d.kind,d.url,d.revision,d.imported,d.flag,d.project,d.memo,
    coalesce(w.source,d.source) AS source,coalesce(w.body,d.body) AS body,coalesce(w.plain,d.plain) AS plain,
    coalesce(w.attention,d.attention) AS attention,coalesce(w.saved,d.modified) AS modified,
    coalesce(w.version,0) AS edition
   FROM docs d LEFT JOIN writing_history w ON w.version=(
    SELECT v.version FROM writing_history v WHERE v.doc=d.id AND v.kind<>'source' ORDER BY v.version DESC LIMIT 1);
  `)
  // Replace the original views atomically once, including on pre-existing installations.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='active_notes'").get()) {
    db.exec(`BEGIN IMMEDIATE;
  DROP VIEW IF EXISTS library_books;
  DROP VIEW IF EXISTS library_docs;
  CREATE VIEW active_notes AS
    SELECT n.* FROM note_books n LEFT JOIN book_state p ON p.book=n.book WHERE p.trashed IS NULL;
  CREATE VIEW library_books AS SELECT book,n FROM book_catalog WHERE trashed IS NULL;
  CREATE VIEW library_docs AS
   SELECT d.id,d.external,d.origin,n.book,coalesce(l.folder,d.folder) AS folder,
     coalesce(l.title,d.title) AS title,coalesce(l.tags,d.tags) AS tags,
     d.kind,d.url,d.revision,d.imported,d.flag,d.project,d.memo,d.source,d.body,d.plain,d.attention,d.modified,d.edition,
     coalesce(l.event,0) AS arrangement,(l.folder IS NOT NULL OR n.book<>d.book) AS moved,l.title IS NOT NULL AS renamed,
     l.title IS NOT NULL OR l.folder IS NOT NULL OR l.tags IS NOT NULL AS arranged
   FROM reading_docs d JOIN active_notes n ON n.id=d.id LEFT JOIN doc_layout l ON l.event=(
    SELECT event FROM doc_layout WHERE doc=d.id ORDER BY event DESC LIMIT 1);
  COMMIT;`)
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS archive_prior_import BEFORE UPDATE OF source,body ON docs
   WHEN (OLD.source<>NEW.source OR OLD.body<>NEW.body)
   BEGIN
    INSERT INTO writing_history(doc,kind,saved,source,body,plain,attention)
     VALUES(OLD.id,'source',OLD.imported,OLD.source,OLD.body,OLD.plain,OLD.attention);
   END;
  `)
  const get = (k) => db.prepare('SELECT v FROM settings WHERE k=?').get(k)?.v
  const put = (k, v) => db.prepare('INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)').run(k, v)
  const del = (k) => db.prepare('DELETE FROM settings WHERE k=?').run(k)
  async function credentials(c) {
    if (c === null) {
      del('yuque')
      return
    }
    if (c) {
      put('yuque', await Iron.seal(c, key, Iron.defaults))
      return
    }
    return get('yuque') ? Iron.unseal(get('yuque'), key, Iron.defaults) : null
  }
  const prior = db.prepare(`SELECT d.id,d.revision,d.attention,d.book,m.book AS location FROM docs d
    LEFT JOIN doc_location m ON m.doc=d.id WHERE d.external=?`)
  const hidden = db.prepare('SELECT 1 FROM book_state WHERE book=? AND trashed IS NOT NULL')
  function last(d) {
    const prev = prior.get(d.external)
    if (hidden.get(prev?.location ?? d.book) || (prev && hidden.get(prev.location ?? prev.book)))
      throw new InputError('该知识库已移到回收站，请先恢复后再导入。')
    return prev
  }
  const upsert =
    db.prepare(`INSERT INTO docs(external,origin,book,folder,title,body,plain,source,tags,kind,url,revision,modified,imported,attention)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(external) DO UPDATE SET origin=excluded.origin,book=excluded.book,folder=excluded.folder,title=excluded.title,body=excluded.body,
      plain=excluded.plain,source=excluded.source,tags=excluded.tags,kind=excluded.kind,url=excluded.url,revision=excluded.revision,modified=excluded.modified,imported=excluded.imported,attention=excluded.attention`)
  function save(d) {
    if (!d.plain.trim() && !d.body.trim()) d.attention = d.attention || '没有收到笔记正文，请到语雀查看原文。'
    const prev = last(d)
    if (prev && !d.body.trim() && !d.plain.trim()) {
      db.prepare('UPDATE docs SET attention=? WHERE id=?').run(
        '未读取到新正文，仍显示上次保存的内容。',
        prev.id
      )
      return 'kept'
    }
    upsert.run(
      d.external,
      d.origin,
      d.book,
      d.folder || '',
      d.title || '未命名',
      d.body,
      d.plain,
      d.source || '',
      d.tags || '',
      d.kind || '文档',
      d.url || '',
      d.revision || '',
      d.modified || iso(),
      iso(),
      d.attention || ''
    )
    return prev ? 'updated' : 'added'
  }
  function unchanged(d) {
    const prev = last(d)
    if (prev && !prev.attention && d.revision && prev.revision === d.revision) {
      db.prepare('UPDATE docs SET book=?,folder=?,title=?,url=?,tags=? WHERE id=?').run(
        d.book,
        d.folder || '',
        d.title,
        d.url || '',
        d.tags || '',
        prev.id
      )
      return true
    }
    return false
  }
  function list({ q = '', book = '', mode = '', project = '', page = '0' }) {
    const parts = [],
      args = []
    if (book) {
      parts.push('book=?')
      args.push(book)
    }
    if (mode === 'flag') parts.push('flag=1')
    if (mode === 'attention') parts.push("attention<>''")
    if (mode === 'short') parts.push("kind='小记'")
    if (project) {
      parts.push('project=?')
      args.push(project)
    }
    for (const term of String(q).trim().slice(0, 160).split(/\s+/).filter(Boolean).slice(0, 6)) {
      parts.push("instr(lower(title||' '||plain||' '||tags||' '||memo||' '||folder),lower(?))>0")
      args.push(term)
    }
    const where = parts.length ? ' WHERE ' + parts.join(' AND ') : ''
    const total = db.prepare('SELECT count(*) n FROM library_docs' + where).get(...args).n
    const rows = db
      .prepare(
        'SELECT id,book,folder,title,modified,flag,project,kind,attention,substr(plain,1,140) summary FROM library_docs' +
          where +
          ' ORDER BY modified DESC,id DESC LIMIT 60 OFFSET ?'
      )
      .all(...args, 60 * Math.max(0, parseInt(page) || 0))
    return { rows, total }
  }
  function stats() {
    const counts = db
      .prepare(
        "SELECT count(*) total, count(*) FILTER(WHERE flag=1) flagged, count(*) FILTER(WHERE attention<>'') attention, count(*) FILTER(WHERE kind='小记') short FROM library_docs"
      )
      .get()
    counts.books = db
      .prepare('SELECT book,n,pinned,visits FROM book_catalog WHERE trashed IS NULL ORDER BY book')
      .all()
    counts.projects = db
      .prepare("SELECT project,count(*) n FROM library_docs WHERE project<>'' GROUP BY project")
      .all()
    return counts
  }
  function asset(bytes, mime, filename) {
    const id = hash(bytes),
      file = join(dir, 'media', id)
    if (!existsSync(file)) {
      checkSpace(dir)
      const tmp = join(dir, 'tmp', randomUUID())
      writeFileSync(tmp, bytes, { mode: 0o600 })
      renameSync(tmp, file)
    }
    db.prepare('INSERT OR IGNORE INTO media VALUES(?,?,?)').run(id, filename, mime)
    return id
  }
  function job(j) {
    if (!j.id) j.id = Number(db.prepare("INSERT INTO jobs(state) VALUES('{}')").run().lastInsertRowid)
    db.prepare('UPDATE jobs SET state=? WHERE id=?').run(JSON.stringify(j), j.id)
  }
  const history = () =>
    db
      .prepare('SELECT state FROM jobs ORDER BY id DESC LIMIT 12')
      .all()
      .map((x) => JSON.parse(x.state))
  for (const j of history())
    if (j.running)
      job({
        ...j,
        running: false,
        ended: iso(),
        status: '服务重启中断了任务。已保存的笔记仍在，请重新发起同步。',
      })
  return { db, dir, put, get, del, job, history, save, unchanged, stats, list, credentials, asset }
}
