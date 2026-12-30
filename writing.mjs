import { load } from 'cheerio'
import { prepareDocument, render, isImage } from './content.mjs'
import { hash, InputError, iso, checkSpace } from './store.mjs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { lstatSync, createReadStream } from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import express from 'express'

const ensure = (ok, msg) => {
  if (!ok) throw new InputError(msg)
}
const mediaPath = /^\/library\/api\/media\/([0-9a-f]{64})$/
const notePath = /^\/library\/#external=file%3A[a-f0-9]{64}$/i
const versionOf = (d) =>
  hash(JSON.stringify([d.id, d.book, d.edition, d.imported, d.revision, d.source, d.body]))
const privateRoute = /(?:^|[<(\s"'])\/library\/(?:api\/|#external=)/im
export function visibleNote(s, id) {
  const field = String(id).startsWith('file:') ? 'external' : 'id'
  const d = s.db
    .prepare('SELECT *,CAST(source AS BLOB) AS rawBytes FROM library_docs WHERE ' + field + '=?')
    .get(id)
  if (!d) return
  // node:sqlite TEXT retrieval stops at embedded NULs; decode the complete UTF-8 instead.
  d.source = Buffer.from(d.rawBytes).toString('utf8')
  delete d.rawBytes
  d.version = versionOf(d)
  d.editable = d.kind !== 'PDF' && !!d.source && Buffer.byteLength(d.source) <= 4 * 1024 * 1024
  return d
}
function note(s, id) {
  const d = visibleNote(s, id)
  ensure(d, '这篇笔记已无法打开，请刷新列表。')
  return d
}
function localPath(u) {
  if (!u || /^(?:[a-z][a-z0-9+.-]*:|[\\/#?])/i.test(u)) return null
  let raw
  try {
    raw = decodeURIComponent(u.split(/[?#]/)[0]).normalize('NFC')
  } catch {
    return null
  }
  if (!raw || raw.startsWith('/') || /[\\:\x00-\x1f\x7f]/.test(raw)) return null
  const rel = path.posix.normalize(raw)
  if (rel === '.' || rel === '..' || rel.endsWith('/') || rel.length > 1800) return null
  return rel
}
const refkey = (u) => localPath(u) || u
// The importer substituted known local URLs in the rendered HTML only. Align
// those URLs with the exact same parser's ordered tokens, independently per tag.
// Never resolve a filename from the editor against the server's filesystem.
export function references(s, d) {
  const files = new Map(),
    notes = new Map()
  if (!d.body.includes('/library/')) return { files, notes }
  const $ = prepareDocument({ body: d.source, format: 'markdown' }, { exporter: d.origin === '语雀导出' })
  const saved = load(d.body, {}, false)
  const find = s.db.prepare('SELECT id,mime FROM media WHERE id=?')
  for (const [tag, attribute] of [
    ['img', 'src'],
    ['a', 'href'],
  ]) {
    const a = $(tag).toArray(),
      b = saved(tag).toArray()
    if (!b.some((el) => saved(el).attr(attribute)?.startsWith('/library/'))) continue
    ensure(a.length === b.length, '正文和附件无法一一匹配，已暂停保存或打包。请保留原件。')
    for (let i = 0; i < b.length; i++) {
      const target = saved(b[i]).attr(attribute) || ''
      const ref = ($(a[i]).attr(attribute) || $(a[i]).attr('data-src') || '').trim()
      const id = mediaPath.exec(target)?.[1]
      if (id) {
        const m = find.get(id),
          key = refkey(ref)
        ensure(
          ref && m && (!files.has(key) || files.get(key).id === id),
          '图片或附件引用不完整，检查链接后再保存或打包。'
        )
        files.set(key, { ...m, relative: localPath(ref) })
      } else if (notePath.test(target) && ref) notes.set(refkey(ref), target)
    }
  }
  return { files, notes }
}
export async function draft(s, d, source) {
  ensure(
    d.editable && typeof source === 'string' && Buffer.byteLength(source) <= 4 * 1024 * 1024,
    '只能编辑文本笔记，正文不能超过 4 MiB。'
  )
  ensure(!privateRoute.test(source), '请使用相对路径引用文件，移除正文中的内部接口地址。')
  const { files, notes } = references(s, d)
  const used = new Set()
  const result = await render(
    s,
    { body: source, format: 'markdown' },
    {
      localOnly: true,
      exporter: d.origin === '语雀导出',
      existing: (url, image) => {
        const item = files.get(refkey(url))
        if (item && (!image || isImage(item.mime))) {
          used.add(refkey(url))
          return item
        }
      },
      doclink: (url) => notes.get(refkey(url)),
    }
  )
  return { ...result, removed: files.size - used.size }
}
function findVersion(s, id, value) {
  const v =
    value === 'source'
      ? s.db
          .prepare(
            'SELECT CAST(source AS BLOB) source,body,plain,attention,imported AS saved FROM docs WHERE id=?'
          )
          .get(id)
      : s.db
          .prepare(
            'SELECT CAST(source AS BLOB) source,body,plain,attention,saved FROM writing_history WHERE doc=? AND version=?'
          )
          .get(id, value)
  ensure(v, '找不到所选版本，请重新打开版本历史。')
  v.source = Buffer.from(v.source).toString('utf8')
  return v
}
function conflict(res) {
  return res
    .status(409)
    .json({ error: '笔记已有新版本，本次修改未保存。请先复制或下载草稿，再打开最新版本合并修改。' })
}
// Store the title alongside existing layout overrides, leaving the import intact.
function rename(s, d, title) {
  ensure(
    !s.db
      .prepare('SELECT 1 FROM library_docs WHERE book=? AND folder=? AND title=? AND id<>?')
      .get(d.book, d.folder, title, d.id),
    '同一目录已有这个标题，请换一个名称。'
  )
  const layout = s.db
    .prepare('SELECT folder,tags FROM doc_layout WHERE event=? AND doc=?')
    .get(d.arrangement, d.id)
  s.db
    .prepare('INSERT INTO doc_layout(doc,title,folder,tags,saved) VALUES(?,?,?,?,?)')
    .run(d.id, title, layout?.folder ?? null, layout?.tags ?? null, iso())
}
function persist(s, d, change, kind, res, title) {
  checkSpace(s.dir)
  s.db.exec('BEGIN IMMEDIATE')
  try {
    const current = note(s, d.id)
    if (current.version !== d.version || current.arrangement !== d.arrangement) {
      s.db.exec('ROLLBACK')
      return conflict(res)
    }
    const renamed = title !== undefined && title !== current.title
    if (renamed) rename(s, current, title)
    const changed = current.source !== change.source || current.body !== change.body
    if (changed) {
      addEdition(s, d.id, kind, change)
    }
    s.db.exec('COMMIT')
    return res.json({ changed: changed || renamed })
  } catch (e) {
    if (s.db.isTransaction) s.db.exec('ROLLBACK')
    throw e
  }
}
const safeName = (title) =>
  title
    .replace(/[\/\\:*?"<>|\x00-\x1f\x7f]/g, '_')
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/, '') || '笔记'
export function addEdition(s, id, kind, change) {
  return s.db
    .prepare('INSERT INTO writing_history(doc,kind,saved,source,body,plain,attention) VALUES(?,?,?,?,?,?,?)')
    .run(id, kind, iso(), change.source, change.body, change.plain, change.attention).lastInsertRowid
}
export function archiveFor(s, d) {
  ensure(!privateRoute.test(d.source), '源码中包含内部地址，请检查文中链接。')
  const { files } = references(s, d)
  const archive = new JSZip(),
    paths = new Set()
  const local = [...files.values()].filter((x) => x.relative)
  const depth = Math.max(0, ...local.map((m) => (m.relative.match(/^(\.\.\/)+/)?.[0].length || 0) / 3))
  ensure(depth <= 64, '引用的文件路径层级过多，请缩短路径后再打包。')
  const root = '正文/'.repeat(depth),
    mdName = root + safeName(d.title) + '.md'
  paths.add(mdName.toLowerCase())
  archive.file(mdName, d.source, { createFolders: false })
  for (const m of local) {
    const out = path.posix.join(root, m.relative)
    ensure(
      !out.startsWith('/') &&
        out.split('/').every((p) => p && p !== '.' && p !== '..' && !/[\\:\x00-\x1f]/.test(p)) &&
        !paths.has(out.toLowerCase()),
      '有文件路径被占用或不允许使用，未生成压缩包。'
    )
    paths.add(out.toLowerCase())
    const disk = path.join(s.dir, 'media', m.id)
    ensure(lstatSync(disk, { throwIfNoEntry: false })?.isFile(), '缺少附件，已停止打包。请检查原始文件。')
    archive.file(
      out,
      Readable.from(
        (async function* () {
          yield* createReadStream(disk)
        })(),
        { objectMode: false }
      ),
      { binary: true, createFolders: false }
    )
  }
  return archive
}
export function installWriting(api, s) {
  const body = express.json({ limit: '12mb' })
  const base = '/notes/:id'
  const current = (req) => note(s, req.params.id)
  api.get(base + '/history', (req, res) => {
    const d = current(req)
    const rows = s.db
      .prepare(
        `SELECT version,CASE WHEN EXISTS(SELECT 1 FROM mcp_activity WHERE edition=w.version)
   THEN 'mcp' ELSE kind END AS kind,saved,length(CAST(source AS BLOB)) AS bytes FROM writing_history w WHERE doc=? ORDER BY version DESC`
      )
      .all(d.id)
    const original = s.db
      .prepare('SELECT imported AS saved,length(CAST(source AS BLOB)) AS bytes FROM docs WHERE id=?')
      .get(d.id)
    res.json({
      version: d.version,
      active: d.edition || 'source',
      rows: [{ version: 'source', kind: 'latest', ...original }, ...rows],
    })
  })
  api.get(base + '/history/:version', (req, res) => {
    const d = current(req)
    const v = findVersion(s, d.id, req.params.version)
    res.json({ source: v.source })
  })
  api.post(base + '/restore', body, (req, res) => {
    const d = current(req)
    if (d.version !== req.body?.version) return conflict(res)
    const v = findVersion(s, d.id, req.body.target)
    persist(s, d, v, 'restore', res)
  })
  api.post(base + '/preview', body, async (req, res) => {
    const d = current(req)
    if (req.body?.version !== d.version) return conflict(res)
    const { body: html, attention, removed } = await draft(s, d, req.body.source)
    res.json({ body: html, attention, removed })
  })
  api.post(base + '/write', body, async (req, res) => {
    const d = current(req)
    if (req.body?.version !== d.version) return conflict(res)
    const { source, title, arrangement } = req.body
    if (title !== undefined) {
      ensure(
        typeof title === 'string' &&
          title.trim().length > 0 &&
          title.trim().length <= 300 &&
          !/[\p{Cc}\p{Cs}]/u.test(title),
        '标题不能为空或含有控制字符，最多 300 个字符。'
      )
      if (arrangement !== d.arrangement) return conflict(res)
    }
    const name = title?.trim()
    if (d.source === source) {
      if (name === undefined || name === d.title) return res.json({ changed: false })
      return persist(s, d, d, 'manual', res, name)
    }
    ensure(typeof source === 'string' && source.trim(), '请填写笔记正文后再保存。')
    const change = await draft(s, d, source)
    if (change.removed && req.body.confirmRemoved !== true)
      return res.json({ removed: change.removed, changed: false })
    return persist(s, d, change, 'manual', res, name)
  })
  api.get(base + '/export/:format', async (req, res) => {
    const d = current(req),
      fmt = req.params.format
    ensure(d.source && !privateRoute.test(d.source), '这篇笔记暂时无法导出为 Markdown。')
    ensure(fmt === 'md' || fmt === 'zip', '请选择 Markdown 或 ZIP 格式。')
    const zip = fmt === 'zip' ? archiveFor(s, d) : null
    res.set('Content-Security-Policy', "default-src 'none'; sandbox")
    res.attachment(safeName(d.title) + '.' + fmt)
    if (!zip) return res.type('text/markdown; charset=utf-8').send(Buffer.from(d.source))
    res.type('application/zip')
    await pipeline(
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' }),
      res
    )
  })
}
