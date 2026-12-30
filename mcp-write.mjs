import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { InputError, iso, checkSpace } from './store.mjs'
import { draft, visibleNote, addEdition } from './writing.mjs'

const requireThat = (test, message) => {
  if (!test) throw new InputError(message)
}
const label = (n) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u)
const title = label(256)
const folders = z
  .array(label(100).refine((v) => !v.includes(' / ') && v !== '.' && v !== '..'))
  .max(16)
  .describe('从库根开始的目录名数组，空数组表示库根。每一级是一个完整名称。')
const tags = z.array(label(40)).max(20)
const target = {
  doc_id: z.int().positive(),
  version: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .describe('最新列表或正文返回的 version。冲突时请重新读取，不可盲目覆盖。'),
}
const markdown = z
  .string()
  .min(1)
  .refine((v) => v.isWellFormed() && !!v.trim())
const tagString = (a) => [...new Set(a)].join(' · ')
const stale = '权限或版本已改变。此次修改未保存，请重新读取笔记。'

// No filesystem access or network fetches from submitted Markdown. Reuse the
// web editor's rendering and its map of this document's original attachments.
async function renderChange(s, prior, text) {
  requireThat(
    text.trim() && text.isWellFormed() && Buffer.byteLength(text) <= 4194304,
    '请填写正文，修改后的内容需控制在 4 MiB 以内。'
  )
  requireThat(
    (text.match(/\x00/g) || []).length === ((prior?.source || '').match(/\x00/g) || []).length,
    '原文包含特殊字符，请保留这些字符再提交。'
  )
  const change = await draft(s, prior || { editable: true, body: '', source: '', origin: 'MCP 新建' }, text)
  requireThat(!change.removed, '原有的图片或附件链接被移除，请保留链接后再保存。')
  requireThat(change.source === text, '无法完整保存正文，请检查 Markdown 格式。')
  return change
}
export function registerChanges({ s, work, grant, selected, scope, bookId, info, tool }) {
  const { db } = s
  const books = new Map(selected.map((b) => [b.scope, b.book]))
  const item = (id) =>
    db
      .prepare(
        'SELECT id,title,book,folder,tags,arrangement,modified,imported,revision,edition FROM library_docs WHERE id=?'
      )
      .get(id)
  function current(a) {
    const d = item(a.doc_id)
    requireThat(d && books.has(bookId(d.book)) && info(d).version === a.version, stale)
    return d
  }
  function commit(run) {
    requireThat(!work.busy(), '请等导入任务结束后再修改笔记。')
    checkSpace(s.dir)
    db.exec('BEGIN IMMEDIATE')
    try {
      // This is a second authorization check after all asynchronous rendering.
      requireThat(
        db
          .prepare('SELECT 1 FROM mcp_grants WHERE id=? AND revision=? AND expires>? AND revoked IS NULL')
          .get(grant.id, grant.revision, Date.now()),
        stale
      )
      const result = run()
      db.exec('COMMIT')
      return result
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw e
    }
  }
  function log(action, book, id = null, edition = null) {
    db.prepare('INSERT INTO mcp_activity(client,action,book,doc,edition,created) VALUES(?,?,?,?,?,?)').run(
      grant.id,
      action,
      book,
      id,
      edition,
      iso()
    )
  }
  function unique(book, folder, name, except = 0) {
    requireThat(
      !db
        .prepare('SELECT 1 FROM library_docs WHERE book=? AND folder=? AND title=? AND id<>?')
        .get(book, folder, name, except),
      '这个文件夹里已有同名笔记，请使用其他标题。'
    )
  }
  if (grant.createBook)
    tool(
      'library_create_book',
      '在私库内新建空知识库。仅把真正新建的库加入当前 Key，不会接入或改动同名旧库。',
      { name: label(120) },
      (a) =>
        commit(() => {
          const name = a.name.normalize('NFC'),
            book_id = bookId(name)
          const list = JSON.parse(grant.books)
          requireThat(
            list.length < 500 &&
              !list.includes(book_id) &&
              !db.prepare('SELECT 1 FROM book_catalog WHERE book=?').get(name),
            '无法新建知识库，请检查库名和已授权的库数量。'
          )
          db.prepare('INSERT INTO local_books(book,created) VALUES(?,?)').run(name, iso())
          db.prepare('UPDATE mcp_grants SET books=?,revision=revision+1 WHERE id=?').run(
            JSON.stringify([...list, book_id]),
            grant.id
          )
          log('book', name)
          return { book_id, name, count: 0 }
        }),
      true
    )
  if (grant.createDoc)
    tool(
      'library_create_doc',
      '在指定授权库创建新 Markdown 文档。不会覆盖同名文档。请勿包含私库接口地址。',
      {
        book_id: scope,
        title,
        markdown,
        folders: folders.optional(),
        tags: tags.optional(),
      },
      async (a) => {
        const book = books.get(a.book_id)
        requireThat(book, '请指定允许写入的知识库。')
        const folder = (a.folders || []).join(' / ')
        const rendered = await renderChange(s, null, a.markdown)
        return commit(() => {
          requireThat(db.prepare('SELECT 1 FROM library_books WHERE book=?').get(book), stale)
          unique(book, folder, a.title)
          const external = 'local:' + randomUUID()
          s.save({
            external,
            origin: 'MCP 新建',
            book,
            folder,
            title: a.title,
            tags: tagString(a.tags || []),
            ...rendered,
          })
          const { id } = db.prepare('SELECT id FROM docs WHERE external=?').get(external)
          log('create', book, id)
          return { ...info(item(id)), warning: rendered.attention }
        })
      },
      true
    )
  if (grant.editDoc && grant.read)
    tool(
      'library_update_doc',
      '按版本修改已授权文档。append 在末尾原样追加 markdown，replace_text 仅替换唯一匹配的 old_text，replace_all 替换整篇。保留图片附件，保存为可恢复的本地版本。',
      {
        ...target,
        mode: z.enum(['append', 'replace_text', 'replace_all']),
        markdown,
        old_text: z.string().min(1).optional(),
      },
      async (a) => {
        const before = current(a)
        const d = visibleNote(s, before.id)
        requireThat(d.editable, '此笔记的正文无法修改。')
        requireThat(
          (a.mode === 'replace_text') === !!a.old_text,
          '使用 replace_text 时请填写 old_text，其他模式请省略该字段。'
        )
        let next = a.markdown
        if (a.mode === 'append') next = d.source + a.markdown
        if (a.mode === 'replace_text') {
          const at = d.source.indexOf(a.old_text)
          requireThat(
            at >= 0 && at === d.source.lastIndexOf(a.old_text),
            '找不到唯一匹配，请提供在原文中只出现一次的片段。'
          )
          next = d.source.slice(0, at) + a.markdown + d.source.slice(at + a.old_text.length)
        }
        if (next === d.source) return { ...info(before), changed: false }
        const rendered = await renderChange(s, d, next)
        return commit(() => {
          const fresh = current(a)
          requireThat(visibleNote(s, d.id).version === d.version, stale)
          const edition = addEdition(s, d.id, 'manual', rendered)
          log('update', fresh.book, d.id, edition)
          return { ...info(item(d.id)), changed: true, warning: rendered.attention }
        })
      },
      true
    )
  if (grant.organize)
    tool(
      'library_organize_doc',
      '按版本整理单篇文档，可改标题、移动至同一库内的多级目录或设置标签。省略的字段保持不变。子文档保留在原位置，不修改正文、项目和私人备注。',
      {
        ...target,
        title: title.optional(),
        folders: folders.optional(),
        tags: tags.optional(),
      },
      (a) =>
        commit(() => {
          const d = current(a)
          requireThat(a.title || a.folders || a.tags, '请指定要修改的标题、目录或标签。')
          const previous = db
            .prepare('SELECT title,folder,tags FROM doc_layout WHERE event=?')
            .get(d.arrangement)
          const name = a.title ?? previous?.title ?? null
          const folder = a.folders?.join(' / ') ?? previous?.folder ?? null
          const labels = a.tags ? tagString(a.tags) : (previous?.tags ?? null)
          if (
            (name ?? d.title) === d.title &&
            (folder ?? d.folder) === d.folder &&
            (labels ?? d.tags) === d.tags &&
            !a.folders
          )
            return { ...info(d), changed: false }
          if ((name ?? d.title) !== d.title || (folder ?? d.folder) !== d.folder)
            unique(d.book, folder ?? d.folder, name ?? d.title, d.id)
          db.prepare('INSERT INTO doc_layout(doc,title,folder,tags,saved) VALUES(?,?,?,?,?)').run(
            d.id,
            name,
            folder,
            labels,
            iso()
          )
          log('organize', d.book, d.id)
          return { ...info(item(d.id)), changed: true }
        }),
      true
    )
}
