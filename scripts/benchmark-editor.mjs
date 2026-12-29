// Run on loopback with a disposable library. Time a page reload through automatic editor startup.
import { createInstance } from '../tests/instance.mjs'
import { chromium } from 'playwright'
import JSZip from 'jszip'
import assert from 'node:assert/strict'
const instance = await createInstance()
const b = await chromium.launch()
try {
  const pass = instance.setup()
  await instance.start()
  const { origin, root } = instance
  const p = await b.newPage({ viewport: { width: 1440, height: 930 } })
  p.on('pageerror', (e) => console.error(e.message.slice(0, 150)))
  await p.goto(root)
  const headers = { Origin: origin, 'X-Library': '1' }
  const api = (r) => root + 'api/' + r
  await p.request.post(api('login'), { headers, data: { pass } })
  const pack = new JSZip()
  const md =
    '## 清晨观鸟\n\n黎明时，麻雀落在河边的栏杆上，我看见了它的爪子。\n\n| 名称 | 数量 |\n| --- | --- |\n| 鸟 | 3 |\n\n'
  pack.file('测试/时间.md', '# 观察记录\n\n' + md.repeat(100))
  await p.request.post(api('upload'), {
    headers,
    multipart: {
      files: {
        name: 'test.zip',
        mimeType: 'application/zip',
        buffer: await pack.generateAsync({ type: 'nodebuffer' }),
      },
    },
  })
  for (let i = 0; i < 80; i++) {
    const state = await (await p.request.get(api('overview'))).json()
    if (!state.running) {
      assert.equal(state.total, 1)
      break
    }
    await p.waitForTimeout(150)
  }
  const sizes = []
  p.on('response', (r) => {
    if (r.url().includes('/vendor/')) sizes.push(r.url().split('/').pop())
  })
  await p.route('**/vendor/*.js', async (r) => {
    await new Promise((ok) => setTimeout(ok, 120))
    await r.continue()
  })
  // Count from navigation to a ready inline editor, including note retrieval.
  const timings = []
  for (let i = 0; i < 6; i++) {
    await p.reload({ waitUntil: 'domcontentloaded' })
    const ms = await p.evaluate(async () => {
      while (!document.querySelector('#saveNote:enabled')) {
        await new Promise(requestAnimationFrame)
        if (performance.now() > 10000) throw Error('timeout')
      }
      await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    })
    timings.push(ms)
  }
  console.log(
    'Browser: 100 tables, 120ms extra per vendor script, reload to save-enabled plus frame (ms)',
    timings,
    'median of last five',
    timings.slice(1).sort((a, b) => a - b)[2],
    'loaded',
    new Set(sizes)
  )
} finally {
  await b.close()
  await instance.dispose()
}
