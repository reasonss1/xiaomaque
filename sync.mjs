import { YuqueHttp } from 'yuque-open-cli/dist/client/http.js'
import { getCurrentUser } from 'yuque-open-cli/dist/client/api/user.js'
import { listBooks } from 'yuque-open-cli/dist/client/api/book.js'
import { listDocs, getDoc } from 'yuque-open-cli/dist/client/api/doc.js'
import { getToc } from 'yuque-open-cli/dist/client/api/toc.js'
import { render, stamp, folders, docTags, cleanTitle, json } from './content.mjs'
import { iso, checkSpace, InputError } from './store.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
const host = 'https://www.yuque.com'
export function api(token, check = () => {}) {
  const client = new YuqueHttp({ host, token, maxRetries: 3, timeoutMs: 30000 })
  client.axios.defaults.maxRedirects = 0
  client.axios.defaults.maxContentLength = 48 * 1024 * 1024
  let last = 0
  return {
    async get(url, params) {
      await sleep(Math.max(0, 800 - (Date.now() - last)))
      check()
      last = Date.now()
      const res = await client.get(url, params)
      if (!res || res.data == null) throw new InputError('语雀没有返回可读取的数据，请核对授权范围。')
      return res
    },
  }
}
export async function verify(token) {
  if (!token || token.length < 8 || token.length > 512 || !/^[!-~]+$/.test(token))
    throw new InputError('请核对语雀令牌。')
  const http = api(token)
  const u = await getCurrentUser(http)
  if (!u?.login || !u?.id) throw new InputError('未能读取当前语雀账号。')
  await listBooks(http, 'user', u.login, { limit: 1 })
  return u
}
async function collect(pager, check) {
  const rows = [],
    seen = new Set()
  for (let offset = 0; ; ) {
    check()
    const page = await pager({ offset, limit: 100 })
    if (!Array.isArray(page)) throw new InputError('知识库列表格式与语雀接口不符。')
    if (!page.length) break
    const newRows = page.filter((r) => !seen.has(r.id))
    if (!newRows.length) throw new InputError('语雀分页重复，请核对同步数量。')
    for (const r of newRows) {
      seen.add(r.id)
      rows.push(r)
    }
    offset += page.length
    if (page.length < 100) break
  }
  return rows
}
async function detail(http, ref, d) {
  const doc = await getDoc(http, ref, String(d.id))
  const data = json(doc.body_table)
  if (Array.isArray(data?.records) && data.records.length < data.totalCount) {
    let page = 1
    while (data.records.length < data.totalCount) {
      const { data: next } = await http.get('/repos/' + ref.id + '/docs/' + d.id, {
        page: ++page,
        page_size: data.pageSize || 100,
      })
      const extra = json(next.body_table)
      if (!extra.records?.length || (extra.page && extra.page !== page))
        throw new InputError('数据表未完整返回。')
      data.records.push(...extra.records)
    }
    doc.body_table = JSON.stringify(data)
  }
  return doc
}
function ensureItem(d) {
  if (!d || typeof d !== 'object') throw new InputError('未取得正文，请检查读取权限。')
}
export async function synchronize(s, c, job, client) {
  const http = client || api(c.token, job.check)
  job.phase('正在读取个人知识库')
  const user = await getCurrentUser(http)
  if (!user?.id || !user?.login || String(user.id) !== String(c.userId))
    throw new InputError('当前授权账号不匹配，请重新连接。')
  const books = await collect((opts) => listBooks(http, 'user', user.login, opts), job.check)
  job.phase('发现 ' + books.length + ' 个个人知识库')
  for (const b of books) {
    job.check()
    const book = cleanTitle(b.name || b.slug),
      ref = { kind: 'id', id: String(b.id) }
    job.phase('同步知识库 · ' + book)
    try {
      const docs = await collect((params) => listDocs(http, ref, params), job.check)
      job.total(docs.length)
      let index = new Map()
      try {
        index = folders(await getToc(http, ref))
      } catch (e) {
        job.warn(book + ' 的目录层级未能读取，继续导入正文。')
      }
      if (Number(b.items_count) > docs.length)
        job.warn(book + ' 的资源数多于已返回文档，请核对画板或受限内容。')
      for (const d of docs) {
        job.check()
        const title = cleanTitle(d.title)
        const info = {
          external: 'yuque:' + user.id + ':doc:' + d.id,
          origin: '语雀同步',
          book,
          folder: index.get(String(d.id)) || index.get(d.slug) || '',
          title,
          tags: docTags(d),
          url:
            host +
            '/' +
            (b.namespace || user.login + '/' + b.slug) +
            '/' +
            encodeURIComponent(d.slug || d.id),
          modified: stamp(d.content_updated_at || d.updated_at),
          revision: [d.updated_at, d.content_updated_at, d.latest_version_id].filter(Boolean).join(':'),
          kind: { Sheet: '表格', Table: '数据表', Board: '画板' }[d.type] || '文档',
        }
        try {
          if (s.unchanged(info)) {
            job.skip()
            continue
          }
          const doc = await detail(http, ref, d)
          ensureItem(doc)
          const note = await render(s, doc, c)
          job.check()
          job.record(s.save({ ...info, ...note, tags: docTags(doc) || info.tags }), note.attention)
        } catch (e) {
          job.fail(book + ' / ' + title, e)
        }
      }
    } catch (e) {
      job.fail(book, e)
    }
  }
  if (!books.length) job.warn('该账号未返回个人知识库，请核对权限。')
  if (!c.notes) return
  job.phase('同步个人小记')
  const seen = new Set()
  try {
    for (let page = 1; ; page++) {
      job.check()
      const { data } = await http.get('/notes', { page, limit: 20 })
      const entries = [...(data.pin_notes || []), ...(data.notes || [])]
      if (!Array.isArray(data.notes)) throw new InputError('语雀没有返回小记列表。')
      let added = 0
      for (let n of entries) {
        job.check()
        if (seen.has(n.id) || n.deleted_at) continue
        seen.add(n.id)
        job.total(1)
        added++
        try {
          const info = {
            external: 'yuque:' + user.id + ':note:' + n.id,
            origin: '语雀同步',
            book: '语雀小记',
            kind: '小记',
            modified: stamp(n.updated_at || n.created_at),
            revision: n.updated_at,
            tags: docTags(n),
          }
          if (
            info.revision &&
            s.db
              .prepare("SELECT 1 FROM docs WHERE external=? AND revision=? AND attention=''")
              .get(info.external, info.revision)
          ) {
            job.skip()
            continue
          }
          n = (await http.get('/notes/' + n.id)).data
          ensureItem(n)
          const doc = await render(s, n, c)
          job.check()
          job.record(
            s.save({
              ...info,
              title: cleanTitle(n.content?.abstract || doc.plain.slice(0, 38) || '语雀小记'),
              ...doc,
            }),
            doc.attention
          )
        } catch (e) {
          job.fail('小记 ' + n.id, e)
        }
      }
      if (!data.has_more) break
      if (!added) throw new InputError('小记分页重复。')
    }
  } catch (e) {
    job.fail('语雀小记', e)
  }
}
export function problem(e) {
  if (e instanceof InputError) return e.message
  return (
    {
      400: '语雀拒绝了请求，请核对当前权限。',
      401: '令牌无效或已过期，请重新连接。',
      403: '读取权限不足，请核对令牌范围。',
      404: '语雀没有返回这一项。',
      429: '语雀暂时限流，可稍后再试。',
    }[e?.statusCode] || '读取失败，请检查网络、文件格式或权限。'
  )
}
export function jobs(s) {
  let current = null,
    cancelled = false
  const busy = () => !!current
  function start(type, task) {
    if (current) throw new InputError('已有任务执行中，请稍后重试。')
    const j = (current = {
      type,
      started: iso(),
      running: true,
      status: '准备中',
      total: 0,
      added: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      attention: 0,
      issues: [],
    })
    cancelled = false
    s.job(j)
    const issue = (msg) => {
      if (j.issues.length < 50) j.issues.push(msg)
    }
    const check = () => {
      if (cancelled) throw new InputError('已停止，已导入的笔记仍保留。')
      checkSpace(s.dir)
    }
    const flush = () => s.job(j)
    const runner = {
      check,
      phase: (n) => {
        j.status = n
        flush()
      },
      total: (n) => {
        j.total += n
        flush()
      },
      skip: () => {
        j.skipped++
        flush()
      },
      record: (state, hint) => {
        if (state === 'kept') {
          j.skipped++
          j.attention++
        } else {
          j[state]++
          if (hint) j.attention++
        }
        flush()
      },
      fail: (name, e) => {
        check()
        if ([401, 429].includes(e?.statusCode)) throw e
        j.failed++
        issue(name + ' · ' + problem(e))
        flush()
      },
      warn: (msg) => {
        issue(msg)
        flush()
      },
    }
    const done = Promise.resolve()
      .then(() => task(runner))
      .then(() => {
        j.status = cancelled
          ? '已停止，保留已导入内容'
          : j.failed || j.issues.length || j.attention
            ? '完成，部分内容需核对'
            : '已完成'
      })
      .catch((e) => {
        j.status = problem(e)
        if (!cancelled) j.failed++
      })
      .finally(() => {
        j.running = false
        j.ended = iso()
        current = null
        flush()
      })
    return { id: j.id, done }
  }
  return {
    busy,
    start,
    stop: () => {
      if (current) cancelled = true
    },
  }
}
