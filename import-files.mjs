import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import tar from 'tar-stream'
import yauzl from 'yauzl'
import { parse } from 'yaml'
import mammoth from 'mammoth'
import { exportIndex } from './exporter.mjs'
import { InputError, hash, checkSpace } from './store.mjs'
import { render, cacheFile, json, stamp, folders, docTags, cleanTitle, esc } from './content.mjs'
const MB = 1024 ** 2
const { basename, dirname, normalize, join, extname } = path.posix
const docRe = /\.(md|markdown|mdown|txt|html?|docx|lake|pdf)$/i
function clean(p) {
  const s = normalize(p.replaceAll('\\', '/')).normalize('NFC')
  if (s === '..' || s.startsWith('../') || s.startsWith('/') || s.includes('\0') || s.length > 1600)
    throw new InputError('无法识别文件夹路径，请检查目录名称')
  return s
}
const plainName = (p) => basename(p, extname(p))
const decode = (buf) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gb18030').decode(buf)
  }
}
function zipName(entry) {
  // Chinese Windows archives may lack both a UTF-8 flag and Unicode extra field.
  if (entry.generalPurposeBitFlag & 0x800 || entry.extraFields.some((f) => f.id === 0x7075))
    return entry.fileName
  const decoded = decode(entry.fileNameRaw)
  return decoded.includes('\ufffd') ? entry.fileName : decoded
}
function relative(from, to) {
  return clean(join(dirname(from), decodeURIComponent(to.split(/[?#]/)[0])))
}
async function unpack(f, tmp, check) {
  const files = new Map()
  let size = 0
  async function take(name, stream) {
    check()
    if (files.size >= 30000) throw new InputError('每个压缩包最多包含 30000 个文件，请拆分后上传')
    const key = clean(name)
    if (files.has(key)) throw new InputError('压缩包中有同路径的文件，请去重后重新打包')
    const file = path.join(tmp, randomUUID())
    const w = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 })
    let n = 0
    await pipeline(
      stream,
      async function* (source) {
        for await (const buf of source) {
          check()
          n += buf.length
          size += buf.length
          if (n > 300 * MB || size > 2048 * MB) throw new InputError('解压后的内容超出限制，请分成多个压缩包')
          yield buf
        }
      },
      w
    )
    if (!key.startsWith('__MACOSX/') && basename(key) !== '.DS_Store') files.set(key, file)
  }
  const header = Buffer.alloc(4),
    fd = fs.openSync(f, 'r')
  fs.readSync(fd, header, 0, 4, 0)
  fs.closeSync(fd)
  if (header[0] === 80 && header[1] === 75) {
    const zip = await yauzl.openPromise(f, { lazyEntries: true, autoClose: false })
    try {
      for await (const entry of zip.eachEntry()) {
        if (entry.fileName.endsWith('/')) continue
        if (entry.isEncrypted()) throw new InputError('压缩包有密码，请去掉密码再上传')
        await take(zipName(entry), await zip.openReadStreamPromise(entry))
      }
    } finally {
      zip.close()
    }
  } else {
    const extract = tar.extract()
    extract.on('entry', (hdr, stream, next) => {
      if (hdr.type !== 'file') {
        stream.on('end', next)
        stream.resume()
        return
      }
      take(hdr.name, stream)
        .then(() => next())
        .catch((err) => extract.destroy(err))
    })
    await pipeline(
      fs.createReadStream(f),
      ...(header[0] === 31 && header[1] === 139 ? [createGunzip()] : []),
      extract
    )
  }
  return files
}
function lakeMeta(files) {
  const m = [...files.keys()].find((n) => basename(n) === '$meta.json')
  if (!m) return
  const a = json(fs.readFileSync(files.get(m), 'utf8'))
  const v = json(a.meta, a),
    book = v.book || v
  let toc = book.tocYml || book.toc_yml || book.toc || v.toc || []
  if (typeof toc === 'string')
    try {
      toc = parse(toc, { maxAliasCount: 30 })
    } catch {
      toc = []
    }
  return { book, toc: Array.isArray(toc) ? toc : [] }
}
function fromJson(file) {
  const r = json(fs.readFileSync(file, 'utf8'))
  return json(r.doc || r.data?.doc || (r.title || r.body || r.body_asl ? r : null), null)
}
export async function uploadFiles(s, files, opts, job) {
  for (const f of files) {
    job.check()
    checkSpace(s.dir)
    const tmp = fs.mkdtempSync(path.join(s.dir, 'tmp', 'read-'))
    try {
      const name = clean(basename(f.name))
      job.phase('正在导入 ' + name)
      const packed = /\.(zip|lakebook|tar|tgz|tar\.gz)$/i.test(name)
      const items = packed ? await unpack(f.path, tmp, job.check) : new Map([[name, f.path]])
      const meta = lakeMeta(items)
      const lake = !!meta || name.toLowerCase().endsWith('.lakebook')
      const defaultBook = cleanTitle(
        opts.book || meta?.book?.name || meta?.book?.title || (packed ? plainName(name) : '文件导入')
      )
      const folderMap = folders(meta?.toc),
        usedAssets = new Set()
      const ignored = (n) => /(?:^|\/)\.yuque_export_state\//i.test(n)
      const docs = [...items.keys()].filter((n) =>
        lake
          ? /\.json$/i.test(n) && !basename(n).startsWith('$')
          : docRe.test(n) && !ignored(n) && !/(?:^|\/)[^/]+\.assets\//i.test(n)
      )
      if (!docs.length)
        throw new InputError(
          '未发现可导入的笔记。请检查包内是否有知识库文档、Markdown、HTML、TXT、DOCX 或 PDF 文件'
        )
      job.total(docs.length)
      const index = lake ? new Map() : exportIndex(items, docs, name, defaultBook, opts.book, job.check)
      const urlFor = (n) =>
        index.has(n) ? '/library/#external=' + encodeURIComponent(index.get(n).external) : undefined
      const seen = new Set()
      let found = 0
      for (const n of docs) {
        job.check()
        try {
          const file = items.get(n),
            ext = extname(n).toLowerCase()
          if (fs.statSync(file).size > (ext === '.pdf' ? 150 : 45) * MB)
            throw new InputError('文件超过大小限制，请拆分文档')
          const spec = index.get(n),
            book = spec?.book || defaultBook
          const bytes = fs.readFileSync(file)
          let revision = hash(bytes)
          let d, raw
          if (lake) {
            d = fromJson(file)
            if (!d) {
              job.skip()
              continue
            }
          } else if (ext === '.docx') {
            d = {
              body_html: (await mammoth.convertToHtml({ buffer: bytes }, { externalFileAccess: false }))
                .value,
            }
          } else if (ext === '.pdf') {
            const a = await cacheFile(s, bytes, basename(n))
            raw = {
              body: '<p><a href="/library/api/media/' + a.id + '">下载 PDF 原件</a></p>',
              plain: 'PDF 附件',
              source: '',
              attention: '已保存 PDF 文件，请下载后阅读',
            }
            d = {}
          } else if (ext === '.lake') {
            d = fromJson(file) || { body: decode(bytes), format: 'html' }
          } else if (ext === '.txt') {
            d = { body_html: '<pre>' + esc(decode(bytes)) + '</pre>' }
          } else if (spec?.info) {
            const body = decode(bytes).slice(spec.info.offset)
            d = { body, title: spec.info.title, updated_at: spec.info.updated, format: 'markdown' }
            // A fresh exported_at alone should not count as an edit.
            revision = hash(JSON.stringify([spec.info.updated, body]))
          } else d = { body: decode(bytes), format: ext.startsWith('.htm') ? 'html' : 'markdown' }
          const title = cleanTitle(d.title || plainName(n))
          const slug = d.slug || plainName(n)
          const folder = lake ? folderMap.get(String(d.id)) || folderMap.get(slug) || '' : spec.folder
          const external = lake
            ? 'lake:' + hash(String(meta?.book?.id || book) + '/' + (d.id || slug))
            : spec.external
          if (spec?.info && seen.has(external)) {
            job.warn('同一文档 ID 出现多次，已跳过重复文件，请检查 ' + n)
            job.skip()
            continue
          }
          if (!raw)
            raw = await render(s, d, {
              fetchFiles: opts.fetchFiles,
              exporter: spec?.exporter,
              resolve: async (link) => {
                if (!link || link.startsWith('#') || link.includes('://')) return
                let fileKey = relative(n, link)
                if (
                  !items.has(fileKey) ||
                  ignored(fileKey) ||
                  (index.has(fileKey) && !fileKey.toLowerCase().endsWith('.pdf'))
                )
                  return
                if (fs.statSync(items.get(fileKey)).size > 80 * MB) return
                usedAssets.add(fileKey)
                return cacheFile(s, fs.readFileSync(items.get(fileKey)), basename(fileKey))
              },
              doclink: (link) => {
                try {
                  const k = relative(n, link)
                  if (items.has(k) && docRe.test(k)) return urlFor(k)
                } catch {}
              },
            })
          const orig = lake ? '语雀文件' : spec?.exporter ? '语雀导出' : '本地文件'
          const row = {
            ...raw,
            origin: orig,
            external,
            book,
            title,
            folder,
            revision,
            tags: docTags(d),
            kind: ext === '.pdf' ? 'PDF' : d.type === 'Sheet' ? '表格' : '文档',
            modified: stamp(d.content_updated_at || d.updated_at || d.updatedAt),
          }
          const existing = s.db
            .prepare('select id,revision,body,title,folder,book,attention from docs where external=?')
            .get(external)
          const same =
            existing &&
            existing.revision === revision &&
            existing.body === row.body &&
            existing.title === title &&
            existing.book === book &&
            existing.folder === folder &&
            existing.attention === row.attention
          job.record(same ? 'skipped' : s.save(row), row.attention)
          seen.add(external)
          found++
        } catch (e) {
          job.fail(basename(n), e)
        }
      }
      if (lake && meta?.toc?.length) {
        const expected = meta.toc.filter((t) => t.type === 'DOC').length
        if (expected > found)
          job.warn('目录列有 ' + expected + ' 篇，已识别 ' + found + ' 篇，请核对原始导出包。')
      }
      if (!found) job.warn('没有读到笔记内容，请检查导出格式。')
      const unused = [...items.keys()].filter(
        (n) => !usedAssets.has(n) && !ignored(n) && !(lake ? /\.json$/i.test(n) : index.has(n))
      )
      if (unused.length)
        job.warn('包内另有 ' + unused.length + ' 个未被引用或无法导入的文件，建议另存原始压缩包。')
    } catch (e) {
      job.fail(f.name, e)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
}
