import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInstance } from './instance.mjs'

test('首次安装、拒绝重新初始化、登录及重启后保留笔记', async (t) => {
  const instance = await createInstance()
  t.after(instance.dispose)
  const { origin, root, dir, setup, start, stop } = instance
  const password = setup()
  const config = () => readFileSync(join(dir, 'secrets.json'), 'utf8')
  const saved = config()
  assert(!saved.includes(password))
  assert.throws(setup)
  assert(config() === saved)
  await start()
  const landing = await fetch(origin)
  assert.equal(landing.url, root)
  assert((await landing.text()).includes('小麻雀'))
  const route = (path) => root + 'api/' + path
  assert.equal((await fetch(route('overview'))).status, 401)

  async function login() {
    const r = await fetch(route('login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Library': '1' },
      body: JSON.stringify({ pass: password }),
    })
    assert.equal(r.status, 200)
    return { Cookie: r.headers.get('set-cookie').split(';')[0] }
  }

  const headers = await login()
  const first = await (await fetch(route('overview'), { headers })).json()
  assert.equal(first.total, 0)
  assert.equal(first.connection, null)
  assert.deepEqual(first.projects, [])

  const data = new FormData()
  data.append('files', new Blob(['## 初次记录\n\n窗外的麻雀。']), '周记.md')
  const imported = await fetch(route('upload'), {
    method: 'POST',
    headers: { ...headers, Origin: origin, 'X-Library': '1' },
    body: data,
  })
  assert.equal(imported.status, 200)
  const job = await imported.json()
  let latest
  for (let i = 0; i < 50; i++) {
    latest = await (await fetch(route('overview'), { headers })).json()
    if (!latest.running) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(latest.history[0].id, job.id)
  assert.equal(latest.history[0].added, 1)
  await stop()
  await start()
  const second = await (
    await fetch(route('notes?q=' + encodeURIComponent('麻雀')), { headers: await login() })
  ).json()
  assert.equal(second.total, 1)
  assert.equal(second.rows[0].title, '周记')
})
