// Temporary, isolated library. No network traffic outside the loopback interface.
import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { availableParallelism } from 'node:os'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import JSZip from 'jszip'
import { createInstance } from '../tests/instance.mjs'

const notesPerBook = 100
const sampleCount = 100
const warmups = 10
const pad = (i) => String(i).padStart(5, '0')
const book = (i) => '模拟手册' + (Math.floor((i - 1) / notesPerBook) + 1)

async function makeArchive(count) {
  const zip = new JSZip()
  let bytes = 0
  for (let i = 1; i <= count; i++) {
    const title = '观察记录 ' + pad(i)
    const parts = ['---', 'doc_id: ' + i, 'title: ' + JSON.stringify(title), '---', '', '# ' + title, '']
    for (let j = 0; j < 8; j++) {
      parts.push(
        '## 样点 ' + (j + 1),
        '',
        '第 ' +
          i +
          ' 次记录。沿着河岸向东走，先在桥边停留，再到林地的第二个观察点。用同一台相机拍摄，保留原图和观察时间。',
        '',
        '- 观察时长 ' + (10 + ((i + j) % 30)) + ' 分钟',
        '- 记录到 ' + (1 + ((i * j) % 17)) + ' 只小鸟',
        ''
      )
    }
    parts.push('检索号' + pad(i))
    const text = parts.join('\n')
    bytes += Buffer.byteLength(text)
    zip.file('yuque_export/' + book(i) + '/野外日记/' + pad(i) + '.md', text)
  }
  return { bytes, zip: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) }
}

async function measure(label, query) {
  const samples = []
  for (let i = 0; i < warmups + sampleCount; i++) {
    const start = performance.now()
    await query(i)
    if (i >= warmups) samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  const percentile = (p) => samples[Math.ceil(sampleCount * p) - 1].toFixed(2)
  console.log(label, 'p50', percentile(0.5), 'ms, p95', percentile(0.95), 'ms')
}

async function bench(count) {
  const { bytes, zip } = await makeArchive(count)
  console.log('notes', count, 'Markdown bytes', bytes, 'ZIP bytes', zip.length)
  const instance = await createInstance()
  const { root, origin, dir } = instance
  const headers = { Origin: origin, 'X-Library': '1', Connection: 'close' }
  async function api(route, body) {
    const json = body !== undefined && !(body instanceof FormData)
    const res = await fetch(root + 'api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: json ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: json ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(120000),
    })
    assert.equal(res.status, 200, route)
    if (route === 'login') headers.Cookie = res.headers.get('set-cookie').split(';')[0]
    return res.json()
  }
  try {
    const pass = instance.setup()
    await instance.start()
    await api('login', { pass })
    const data = new FormData()
    data.append('files', new Blob([zip]), 'yuque_export.zip')
    data.append('fetchFiles', '0')
    const start = performance.now()
    const { id } = await api('upload', data)
    let result
    do {
      if (performance.now() - start > 600000) throw Error('Import timed out')
      await sleep(100)
      result = await api('overview')
    } while (result.running)
    const elapsed = performance.now() - start
    delete headers.Connection
    const job = result.history[0]
    assert.equal(job.id, id)
    assert.equal(job.added, count)
    assert.equal(job.failed + job.attention + job.skipped, 0)
    assert.equal(result.books.length, count / notesPerBook)
    console.log('import seconds', (elapsed / 1000).toFixed(2))
    const file = join(dir, 'data')
    const dbBytes = readdirSync(file)
      .filter((n) => n.startsWith('library.sqlite3'))
      .reduce((sum, n) => sum + statSync(join(file, n)).size, 0)
    console.log('SQLite + WAL + SHM bytes', dbBytes)
    const index = (i) => 1 + ((i * 137) % count)
    await measure('first page', async () => {
      const r = await api('notes?page=0')
      assert.equal(r.rows.length, 60)
      assert.equal(r.total, count)
    })
    await measure('one note', async (i) => {
      const r = await api('notes/' + index(i))
      assert.equal(r.id, index(i))
      assert(r.body.length > 0)
    })
    await measure('one book tree', async (i) => {
      const r = await api('tree?' + new URLSearchParams({ book: book(index(i)) }))
      assert.equal(r.rows.length, notesPerBook)
    })
    await measure('body search', async (i) => {
      const term = '检索号' + pad(index(i))
      const r = await api('notes?' + new URLSearchParams({ q: term }))
      assert.equal(r.total, 1)
      assert.equal(r.rows[0].title, '观察记录 ' + pad(index(i)))
    })
  } finally {
    await instance.dispose()
  }
}
console.log(process.platform, process.arch, process.version, 'available CPUs', availableParallelism())
for (const count of [1000, 3000]) await bench(count)
