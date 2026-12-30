import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createInstance } from './instance.mjs'

const instance = await createInstance()
const { root, origin } = instance
const browser = await chromium.launch()
try {
  const pass = instance.setup()
  await instance.start()
  const page = await browser.newPage({ viewport: { width: 1360, height: 990 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401/.test(m.text())) errors.push(m.text().slice(0, 100))
  })
  page.on('request', (r) => {
    if (!r.url().startsWith(origin + '/')) errors.push('external request')
  })
  const $ = (s) => page.locator(s).first()
  const click = (s) => $(s).click()
  const api = async (route) => (await page.request.get(root + 'api/' + route)).json()
  const headers = { Origin: origin, 'X-Library': '1' }
  const source = [
    '# 观察札记',
    '',
    '河岸记录',
    '',
    '| 名称 | 数量 |',
    '| :--- | ---: |',
    '| 甲\\|乙 | 3 |',
    '| 芦苇 | 15 |',
    '',
    '```js',
    'const count = 3',
    '```',
    '',
    '> 已核对',
    '',
    '- 草地',
    '- 河湾',
    '',
  ].join('\r\n')
  assert((await page.request.post(root + 'api/login', { headers, data: { pass } })).ok())
  assert(
    (
      await page.request.post(root + 'api/upload', {
        headers,
        multipart: {
          files: {
            name: 'note.md',
            mimeType: 'text/markdown',
            buffer: Buffer.from(source),
          },
        },
      })
    ).ok()
  )
  for (let i = 0; i < 80 && (await api('overview')).running; i++) await page.waitForTimeout(100)
  const id = (await api('notes')).rows[0].id
  const current = async () => (await api('notes/' + id)).source
  assert.equal(await current(), source)
  const open = async () => {
    await $('#composer.direct-edit[open]').waitFor()
    await $('#saveNote:enabled').waitFor()
    await $('.grid-table').waitFor()
    await page.evaluate(async () => {
      const { viewFor } = await import('./vendor/editor.js')
      globalThis.testView = viewFor(document.querySelector('.cm-editor'))
    })
  }
  const text = () => page.evaluate(() => testView.state.doc.toString())
  const box = async (s) => {
    const rect = await $(s).boundingBox()
    assert(rect, s)
    return rect
  }
  const drag = async (s, dx, dy, cancel = false) => {
    const { x, y, width, height } = await box(s)
    const a = x + width / 2,
      b = y + height / 2
    await page.mouse.move(a, b)
    await page.mouse.down()
    await page.mouse.move(a + dx, b + dy, { steps: 12 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const raw = source.replaceAll('\r\n', '\n')
  const col = '.grid-table th .grid-width',
    row = '.grid-table td .grid-height'
  await page.goto(root)
  await open()
  assert.equal(await text(), raw)
  await page.keyboard.type('draft')
  assert((await text()).includes('draft'))
  page.once('dialog', (d) => d.dismiss())
  await click('#nav [data-idx]')
  assert((await text()).includes('draft'))
  await click('[data-command=undo]')
  assert.equal(await text(), raw)
  const pane = async (name) => (await box(name)).width
  const widthBefore = await pane('#composer')
  await click('#toggle-sidebar')
  await $('#sidebar').waitFor({ state: 'hidden' })
  assert((await pane('#composer')) > widthBefore + 180)
  await click('#toggle-notes')
  await $('#notes').waitFor({ state: 'hidden' })
  assert((await pane('#composer')) > widthBefore + 460)
  await page.reload()
  await open()
  assert.equal(await $('#sidebar').isVisible(), false)
  assert.equal(await $('#notes').isVisible(), false)
  await click('#toggle-sidebar')
  await click('#toggle-notes')
  await $('#notes').waitFor()
  await $('#sidebar').waitFor()
  assert.equal(await pane('#composer'), widthBefore)
  assert.equal(await $('.grid-table td').innerText(), '甲|乙')
  const w = (await box('.grid-table th')).width,
    h = (await box('.grid-table td')).height
  if (process.env.XMQ_SHOTS) await page.screenshot({ path: process.env.XMQ_SHOTS + '/live.png' })
  await drag(col, -95, 0, true)
  assert.equal(await text(), raw)
  await drag(col, -95, 0)
  const resized = await text()
  await click('#toggle-notes')
  await click('#toggle-sidebar')
  await click('#toggle-notes')
  await click('#toggle-sidebar')
  assert.equal(await text(), resized)
  assert.match(resized, /<!--xmq-grid:/)
  assert.equal(resized.replace(/<!--xmq-grid:.*-->\n/, ''), raw)
  const near = (a, b) => assert(Math.abs(a - b) < 3, `${a} expected near ${b}`)
  near((await box('.grid-table th')).width, w - 95)
  near((await box('.grid-table th:last-child')).width, w)
  await drag(row, 0, 32)
  near((await box('.grid-table td')).height, h + 32)
  const both = await text()
  await click('[data-command=undo]')
  assert.equal(await text(), resized)
  await click('[data-command=redo]')
  assert.equal(await text(), both)
  await click('.grid-reset')
  assert.equal(await text(), raw)
  await click('[data-command=undo]')
  assert.equal(await text(), both)
  await click('.grid-table td')
  await $('.grid-input').fill('取消')
  await page.keyboard.press('Escape')
  assert.equal(await text(), both)
  await click('.grid-table td')
  await $('.grid-input').fill('雀|鸟')
  await page.keyboard.press('Tab')
  await $('.grid-input').fill('7')
  await page.keyboard.press('Enter')
  const edited = await text()
  assert.equal(edited, both.replace('甲\\|乙 | 3', '雀\\|鸟 | 7'))
  await click('#editorMore')
  await click('[data-view=write]')
  await $('.grid-table').waitFor({ state: 'hidden' })
  assert.equal(await text(), edited)
  await click('#editorMore')
  await click('[data-view=live]')
  const grip = '.grid-block .block-grip'
  const start = await box(grip),
    dest = await box('.visual-quote')
  await drag(grip, 18, dest.y - start.y + dest.height)
  const moved = await text()
  assert(moved.indexOf('<!--xmq-grid:') > moved.indexOf('> 已核对'))
  assert(moved.includes('```js\nconst count = 3\n```'))
  await click('[data-command=undo]')
  assert.equal(await text(), edited)
  await click('[data-command=redo]')
  assert.equal(await text(), moved)
  await click('#editorMore')
  await click('[data-view=preview]')
  await $('#renderDraft table[data-xmq-grid]').waitFor()
  near((await box('#renderDraft th')).width, w - 95)
  await click('#editorMore')
  await click('[data-view=live]')
  await click('.grid-table td:last-child')
  await $('.grid-input').fill('8')
  await page.keyboard.press('Control+s')
  await $('#composer').waitFor({ state: 'hidden' })
  await $('article table[data-xmq-grid]').waitFor()
  near((await box('article th')).width, w - 95)
  near((await box('article td')).height, h + 32)
  assert.equal(await current(), moved.replace('雀\\|鸟 | 7', '雀\\|鸟 | 8').replaceAll('\n', '\r\n'))
  await page.reload()
  await open()
  near((await box('.grid-table th')).width, w - 95)
  near((await box('.grid-table td')).height, h + 32)
  await page.setViewportSize({ width: 390, height: 844 })
  if (process.env.XMQ_SHOTS) await page.screenshot({ path: process.env.XMQ_SHOTS + '/mobile.png' })
  await page.waitForFunction(
    () =>
      document.querySelector('.grid-block .grid-scroll')?.scrollWidth >
      document.querySelector('.grid-block .grid-scroll')?.clientWidth
  )
  await click('#editorBack')
  await $('#notes').waitFor()
  await click('#notes .card')
  await open()
  await click('#saveNote')
  assert.equal((await api('notes/' + id + '/history')).rows.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'Grid resize, scroll, reset, editable cells, cancel, move, undo/redo, preview, CRLF, Ctrl+S and reload OK'
  )
} finally {
  await browser.close()
  await instance.dispose()
}
