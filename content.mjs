import MarkdownIt from 'markdown-it'
import sanitize from 'sanitize-html'
import { layoutComment } from './static/table-layout.js'
import { load } from 'cheerio'
import { fileTypeFromBuffer } from 'file-type'
import { hash } from './store.mjs'
import path from 'node:path'
const md = new MarkdownIt({ html: true, breaks: true, linkify: false, maxNesting: 32 })
const exporterMd = new MarkdownIt({ html: true, breaks: true, linkify: false, maxNesting: 32 })
for (const parser of [md, exporterMd]) {
  for (const tag of ['th_open', 'td_open']) {
    parser.renderer.rules[tag] = (tokens, i, options, env, self) => {
      const align = /^text-align:(left|center|right)$/.exec(tokens[i].attrGet('style'))
      if (align) tokens[i].attrSet('data-xmq-align', align[1])
      return self.renderToken(tokens, i, options)
    }
  }
  parser.renderer.rules.table_open = (tokens, i, options, env, self) => {
    const prev = tokens[i - 1]
    if (prev?.type === 'html_block' && prev.map[1] === tokens[i].map[0]) {
      const code = layoutComment(prev.content)
      if (code) tokens[i].attrSet('data-xmq-grid', code)
    }
    return self.renderToken(tokens, i, options)
  }
}
const destination = exporterMd.helpers.parseLinkDestination
exporterMd.helpers.parseLinkDestination = (src, start, end) => {
  // Yuque Exporter writes literal spaces, parentheses and '#' in local paths.
  // Only adjust its hashed filenames, within Markdown link destinations.
  if (src.startsWith('./', start)) {
    const m = /^\.\/[^<>\r\n/]{1,200}\.assets\/[^<>\r\n/]{1,200}-[0-9a-f]{10}\.[^/\s()]{1,12}(?=\)|\s)/i.exec(
      src.slice(start, Math.min(end, start + 480))
    )
    if (m) {
      const encoded = m[0].split('/').map((part) => {
        try {
          return encodeURIComponent(decodeURIComponent(part))
        } catch {
          return encodeURIComponent(part)
        }
      })
      return { ok: true, pos: start + m[0].length, str: encoded.join('/') }
    }
  }
  return destination(src, start, end)
}
export const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export const json = (v, otherwise = {}) => {
  try {
    return typeof v === 'string' ? JSON.parse(v) : (v ?? otherwise)
  } catch {
    return otherwise
  }
}
export const text = (v) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v, null, 2))
export const stamp = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : '')
export const cleanTitle = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300) || '未命名'
export const docTags = (d) =>
  (Array.isArray(d.tags) ? d.tags : [])
    .map((t) => (typeof t === 'string' ? t : t.title || t.name))
    .filter(Boolean)
    .join(' · ')
function table(rows) {
  return (
    '<table>' +
    rows
      .map(
        (r) =>
          '<tr>' +
          (Array.isArray(r) ? r : Object.values(r))
            .map((v) => '<td>' + esc(text(v?.value ?? v)) + '</td>')
            .join('') +
          '</tr>'
      )
      .join('') +
    '</table>'
  )
}
function richDocument(d, opts) {
  const sheets = json(d.body_sheet || d.bodySheet)
  const dataset = json(d.body_table || d.bodyTable)
  if (Array.isArray(sheets?.data))
    return sheets.data.map((s) => '<h3>' + esc(s.name) + '</h3>' + table(s.table || [])).join('')
  if (Array.isArray(dataset?.records)) return table(dataset.records.map((r) => r.values ?? r))
  if (d.body_html || d.bodyHtml || d.content?.html) return d.body_html || d.bodyHtml || d.content.html
  const raw = text(
    d.content?.source ||
      d.body ||
      d.body_draft ||
      d.body_asl ||
      d.body_lake ||
      d.bodyLake ||
      d.body_sheet ||
      d.body_table
  )
  if (d.format === 'html' || /^\s*(?:<!doctype|<html|<document|<p[ >]|<lake-|<div[ >])/i.test(raw)) return raw
  return (opts.exporter ? exporterMd : md).render(raw)
}
export const isImage = (m) => /^image\/(?:png|jpeg|webp|gif|avif|bmp)$/.test(m)
const assetPath = (id) => '/library/api/media/' + id
export async function cacheFile(store, bytes, filename) {
  let fmt
  try {
    fmt = await fileTypeFromBuffer(bytes)
  } catch {}
  let mime = fmt?.mime || 'application/octet-stream'
  const id = store.asset(bytes, mime, filename.replace(/[\\/\x00-\x1f]/g, '_').slice(-160))
  return { id, mime }
}
const domains = new Set(['cdn.nlark.com', 'cdn.yuque.com', 'yuque-assets.oss-cn-hangzhou.aliyuncs.com'])
async function remote(store, u, opts) {
  const url = new URL(u)
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !domains.has(url.hostname))
    return
  const addr = hash(url.href),
    found = store.db
      .prepare('SELECT media.id,media.mime FROM requests JOIN media ON media.id=requests.id WHERE address=?')
      .get(addr)
  if (found) return found
  if (!opts.fetchFiles) return
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
    headers: { 'user-agent': 'PrivateYuqueReader/1.0' },
  })
  if (!res.ok || (res.headers.get('content-type') || '').includes('text/html')) {
    await res.body?.cancel()
    return
  }
  const chunks = []
  let size = 0
  for await (const part of res.body) {
    size += part.length
    if (size > 40 * 1024 * 1024) return
    chunks.push(part)
  }
  const info = await cacheFile(
    store,
    Buffer.concat(chunks),
    decodeURIComponent(path.posix.basename(url.pathname)) || '附件'
  )
  store.db.prepare('INSERT OR REPLACE INTO requests VALUES(?,?)').run(addr, info.id)
  return info
}
const rules = {
  allowedTags: [
    ...new Set([
      ...sanitize.defaults.allowedTags,
      'img',
      'del',
      'ins',
      'mark',
      'sub',
      'sup',
      'kbd',
      'details',
      'summary',
      'figure',
      'figcaption',
      'br',
      'hr',
    ]),
  ],
  allowedAttributes: {
    table: ['data-xmq-grid'],
    a: ['href', 'rel', 'target'],
    img: ['src', 'loading', 'alt'],
    td: ['colspan', 'rowspan', 'data-xmq-align'],
    th: ['colspan', 'rowspan', 'data-xmq-align'],
    code: ['class'],
    ol: ['start'],
  },
  allowedSchemes: ['http', 'https'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nestingLimit: 80,
}
export function prepareDocument(d, opts = {}) {
  let h = richDocument(d, opts)
  if (d.body_draft && d.body && d.body_draft !== d.body && !['0', 0].includes(d.status))
    h += '<details><summary>另有草稿版本</summary><pre>' + esc(text(d.body_draft)) + '</pre></details>'
  const $ = load(h, {}, false)
  $('head,script,style,svg,iframe,object,embed,noscript,form,link,base,meta').remove()
  for (const el of $('card,lake-card').toArray()) {
    const a = $(el)
    const raw = a.attr('value') || a.attr('data-card-value') || ''
    let obj = {}
    try {
      obj = json(decodeURIComponent(raw.replace(/^data:/, '')))
    } catch {}
    const url = obj?.src || obj?.url
    if (url && typeof url === 'string') {
      if (/image|photo/.test(a.attr('name') || a.attr('type') || ''))
        a.replaceWith($('<img>').attr('src', url))
      else
        a.replaceWith(
          $('<a>')
            .text(obj?.name || '附件')
            .attr('href', url)
        )
    } else if (obj?.code && typeof obj.code === 'string') a.replaceWith($('<pre>').text(obj.code))
    else if (!a.text().trim()) a.replaceWith($('<em>').text('［语雀卡片，详见原文］'))
  }
  return $
}
export async function render(store, d, opts = {}) {
  const source = text(
    d.content?.source ||
      d.body ||
      d.body_asl ||
      d.body_html ||
      d.bodyHtml ||
      d.body_sheet ||
      d.body_table ||
      d.body_lake ||
      d.bodyLake ||
      d.content?.html ||
      d.body_draft
  )
  const $ = prepareDocument(d, opts)
  const warnings = new Set()
  if ($('em').text().includes('语雀卡片') || ['Board', 'Design'].includes(d.type))
    warnings.add('部分卡片或画板可能显示不全，请查看原件')
  for (const el of $('img,a').toArray()) {
    const a = $(el),
      image = el.tagName === 'img',
      field = image ? 'src' : 'href'
    const u = (a.attr(field) || a.attr('data-src') || '').trim()
    let file
    try {
      if (opts.localOnly) file = opts.existing?.(u, image)
      else if (u.startsWith('data:image/') && u.includes(';base64,') && u.length < 14500000)
        file = await cacheFile(store, Buffer.from(u.split(',')[1], 'base64'), '内嵌图片')
      else if (/^https:\/\//i.test(u)) file = await remote(store, u, opts)
      else if (opts.resolve) file = await opts.resolve(u)
    } catch {}
    if (image) {
      if (file && isImage(file.mime)) a.attr({ src: assetPath(file.id), loading: 'lazy' })
      else {
        warnings.add('部分图片未能下载')
        a.replaceWith($('<em>').text('［图片未保存' + (a.attr('alt') ? ' · ' + a.attr('alt') : '') + '］'))
      }
    } else if (file) a.attr('href', assetPath(file.id))
    else if (/^https?:\/\//i.test(u)) {
      a.attr({ rel: 'noreferrer noopener', target: '_blank' })
      try {
        if (domains.has(new URL(u).hostname)) warnings.add('部分附件需要联网查看')
      } catch {}
    } else if (u && !u.startsWith('#')) {
      if (opts.doclink) {
        const local = opts.doclink(u)
        if (local) {
          a.attr('href', local)
          continue
        }
      }
      a.removeAttr('href')
      warnings.add('请检查文中的相对路径链接')
    }
  }
  const body = sanitize($.html(), rules).trim()
  const work = load(body, {}, false)
  work('p,div,li,tr,h1,h2,h3,td,br,pre').after(' ')
  const plain = work.root().text().replace(/\s+/g, ' ').trim()
  if (!plain && !body.includes('<img')) warnings.add('没有读到文字或图片')
  return { body, plain, source, attention: [...warnings].join('。') }
}
export function folders(toc) {
  const dir = new Map(),
    chain = []
  for (const item of toc || []) {
    const depth = Math.max(0, Math.min(60, Number(item.level ?? item.depth ?? 0) || 0))
    if (chain.length > depth) chain.length = depth
    const folder = chain.filter(Boolean).join(' / ')
    for (const k of [item.doc_id, item.docId, item.url, item.slug, item.id]) if (k) dir.set(String(k), folder)
    chain[depth] = cleanTitle(item.title)
  }
  return dir
}
