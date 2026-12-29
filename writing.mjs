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
const versionOf = (d) => hash(JSON.stringify([d.id, d.edition, d.imported, d.revision, d.source, d.body]))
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
  ensure(d, '找不到笔记。')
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
    ensure(a.length === b.length, '有资源无法与源码一一对应，请保留原件，暂不覆盖或打包。')
    for (let i = 0; i < b.length; i++) {
      const target = saved(b[i]).attr(attribute) || ''
      const ref = ($(a[i]).attr(attribute) || $(a[i]).attr('data-src') || '').trim()
      const id = mediaPath.exec(target)?.[1]
      if (id) {
        const m = find.get(id),
          key = refkey(ref)
        ensure(
          ref && m && (!files.has(key) || files.get(key).id === id),
          '本篇资源引用有歧义或缺失，暂不覆盖或打包。'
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
    '仅支持编辑 4 MiB 以内的文本笔记。'
  )
  ensure(!privateRoute.test(source), '请保留源码中的相对路径，不要写入私库接口地址。')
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
  ensure(v, '这一版不存在。')
  v.source = Buffer.from(v.source).toString('utf8')
  return v
}
function conflict(res) {
  return res
    .status(409)
    .json({ error: '这篇笔记已有新版本，未覆盖。请先复制或下载你的草稿，重新打开最新版本后再合并。' })
}
function persist(s, d, change, kind, res) {
  checkSpace(s.dir)
  s.db.exec('BEGIN IMMEDIATE')
  try {
    const current = note(s, d.id)
    if (current.version !== d.version) {
      s.db.exec('ROLLBACK')
      return conflict(res)
    }
    const changed = current.source !== change.source || current.body !== change.body
    if (changed) {
      addEdition(s, d.id, kind, change)
    }
    s.db.exec('COMMIT')
    return res.json({ changed })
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
  ensure(!privateRoute.test(d.source), '源码含私库地址，请先检查引用。')
  const { files } = references(s, d)
  const archive = new JSZip(),
    paths = new Set()
  const local = [...files.values()].filter((x) => x.relative)
  const depth = Math.max(0, ...local.map((m) => (m.relative.match(/^(\.\.\/)+/)?.[0].length || 0) / 3))
  ensure(depth <= 64, '相对路径过深，无法安全打包。')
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
      '压缩包内存在受限或冲突路径，已取消导出。'
    )
    paths.add(out.toLowerCase())
    const disk = path.join(s.dir, 'media', m.id)
    ensure(lstatSync(disk, { throwIfNoEntry: false })?.isFile(), '有附件缺失，未生成不完整压缩包。')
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
    const source = req.body.source
    if (d.source === source) return res.json({ changed: false })
    ensure(typeof source === 'string' && source.trim(), '正文不能为空。')
    const change = await draft(s, d, source)
    if (change.removed && req.body.confirmRemoved !== true)
      return res.json({ removed: change.removed, changed: false })
    return persist(s, d, change, 'manual', res)
  })
  api.get(base + '/export/:format', async (req, res) => {
    const d = current(req),
      fmt = req.params.format
    ensure(d.source && !privateRoute.test(d.source), '没有可安全导出的 Markdown 源码。')
    ensure(fmt === 'md' || fmt === 'zip', '不支持此导出格式。')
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
