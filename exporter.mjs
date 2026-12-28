import fs from 'node:fs'
import path from 'node:path'
import { hash } from './store.mjs'
import { cleanTitle, stamp } from './content.mjs'
const { basename, extname, dirname } = path.posix
const exportRoot = /^yuque_export(?: ?\(\d+\))?$/i
const positive = (v) => /^[1-9]\d{0,19}$/.test(String(v))
const fileKey = (identity) => 'file:' + hash(identity)

// v1.0.7 writes seven scalar fields. Locally redacted copies may omit
// sensitive fields. Only read this small fixed schema, not arbitrary YAML.
function header(file) {
  const fd = fs.openSync(file, 'r')
  const buffer = Buffer.alloc(16384)
  let len
  try {
    len = fs.readSync(fd, buffer, 0, buffer.length, 0)
  } finally {
    fs.closeSync(fd)
  }
  const start = buffer.toString('utf8', 0, len).replace(/^\uFEFF/, '')
  const block = /^---\r?\n((?:[^\r\n]+\r?\n){1,7}?)---(?:\r?\n(?:\r?\n)?|$)/.exec(start)
  if (!block) return
  const fields = Object.create(null)
  for (const line of block[1].trimEnd().split(/\r?\n/)) {
    const m = /^(title|url|doc_id|book_id|updated_at|created_at|exported_at):\s*(.*)$/.exec(line)
    if (!m || m[1] in fields) return
    try {
      const v = /^\d+$/.test(m[2]) ? m[2] : JSON.parse(m[2])
      if (typeof v !== 'string' && v !== null) return
      fields[m[1]] = v
    } catch {
      return
    }
  }
  if (!('doc_id' in fields) && !('book_id' in fields && 'url' in fields)) return
  return {
    title: fields.title,
    doc: fields.doc_id,
    repo: fields.book_id,
    slug: fields.url,
    updated: stamp(fields.updated_at) || stamp(fields.created_at),
    offset: block[0].length,
  }
}

// Build identities before rendering so a relative link can point forward.
export function exportIndex(items, names, archive, defaultBook, override, check) {
  const specs = new Map(),
    prefix = basename(archive, extname(archive))
  const packed = /\.(zip|tar|tgz|tar\.gz)$/i.test(archive)
  const root = packed && exportRoot.test(prefix)
  for (const name of names) {
    check()
    const info = /\.(md|markdown|mdown)$/i.test(name) ? header(items.get(name)) : undefined
    const parts = name.split('/')
    let book = defaultBook
    const wrapped = packed && parts.length > 2 && exportRoot.test(parts[0])
    if (wrapped) parts.shift()
    const grouped = (root || wrapped) && parts.length > 1
    if (grouped) {
      const group = parts.shift()
      if (!override) book = cleanTitle(group)
      else parts.unshift(group)
    } else if (info && packed && parts.length > 1 && parts[0] === prefix) parts.shift()
    const relative = parts.join('/')
    const folder = dirname(relative) === '.' ? '' : dirname(relative).split('/').join(' / ')
    let id = book + '\0' + (grouped || info ? relative : name)
    if (positive(info?.doc)) id = 'yuque-exporter\0doc\0' + info.doc
    else if (positive(info?.repo) && info.slug) id = 'yuque-exporter\0repo\0' + info.repo + '\0' + info.slug
    specs.set(name, { book, folder, info, external: fileKey(id), exporter: !!info || grouped })
  }
  return specs
}
