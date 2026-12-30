import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createInstance } from './instance.mjs'
import { store } from '../store.mjs'

const instance = await createInstance()
const browser = await chromium.launch()
try {
  const pass = instance.setup()
  const db = store(join(instance.dir, 'data'), 'testing')
  const paragraph = '先在河边停留十分钟，记录鸟的数量。'
  const original = [
    '# 早春踏青',
    '',
    paragraph,
    '',
    '| 地点 | 观测结果 |',
    '| --- | --- |',
    '| 浅滩 | 发现一只正在觅食的白鹭 |',
    '| 芦苇荡 | 听见鸟鸣 |',
    '',
    '准备返程。',
    '',
    '<!-- retained -->',
  ].join('\n')
  for (const [i, title] of ['河湾观鸟', '观察日志', '南方旅行'].entries())
    db.save({
      external: 't' + i,
      origin: 'file',
      book: i === 2 ? '旅行随笔' : '自然观察',
      folder: '',
      title,
      source: original,
      plain: paragraph,
      body: '<h1>早春踏青</h1>',
    })
  db.db.close()
  await instance.start()
  const { root, origin } = instance
  const page = await browser.newPage({
    viewport: { width: 1430, height: 880 },
    locale: 'zh-CN',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  const $ = (q) => page.locator(q)
  const click = (q) => $(q).click()
  const press = (k) => page.keyboard.press(k)
  const headers = { Origin: origin, 'X-Library': '1' }
  const api = async (path) => (await page.request.get(root + 'api/' + path)).json()
  const post = (path, data) => page.request.post(root + 'api/' + path, { headers, data })
  const shot = async (name) => {
    if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, name + '.png') })
  }
  const source = () => page.evaluate(() => testView.state.doc.toString())
  const caret = (anchor, head = anchor) =>
    page.evaluate(
      (range) => {
        testView.dispatch({ selection: range, scrollIntoView: true })
        testView.focus()
      },
      { anchor, head }
    )
  const reset = async () => {
    await click('[data-command=undo]')
    assert.equal(await source(), original)
  }
  const action = (id) => click('.block-menu [data-action="' + id + '"]')
  assert((await post('login', { pass })).ok())
  await page.goto(root)
  await click('.book-row:has-text("自然观察")')
  await click('.node-label[data-id="1"]')
  await $('#saveNote:enabled').waitFor()
  await page.evaluate(async () => {
    const { viewFor } = await import('./vendor/editor.js')
    globalThis.testView = viewFor(document.querySelector('.cm-editor'))
  })
  assert.equal(await $('#noteTitle').inputValue(), '河湾观鸟')
  await $('#noteTitle').fill('不保存这个标题')
  await press('Escape')
  assert.equal(await $('#noteTitle').inputValue(), '河湾观鸟')
  assert.equal(await $('#writeStatus').innerText(), '未改动')
  const offset = original.indexOf(paragraph)
  await caret(offset)
  await press('Control+Alt+s')
  assert((await source()).includes(paragraph + '\n\n---\n'))
  assert(await $('#composer').isVisible())
  await reset()
  await caret(offset, offset + 2)
  await press('Control+Alt+Shift+/')
  await $('.shortcut-panel[open]').waitFor()
  await shot('keys')
  await $('.shortcut-panel input').fill('斜体')
  await press('Enter')
  assert.equal(await source(), original.replace('先在', '*先在*'))
  await reset()
  await caret(offset)
  await press('Control+Alt+2')
  assert.equal(await source(), original.replace(paragraph, '## ' + paragraph))
  await reset()
  await caret(offset, offset + 2)
  await press('Control+u')
  assert.equal(await source(), original.replace('先在', '<u>先在</u>'))
  assert(!(await $('.cm-content').innerText()).includes('<u>'))
  await reset()
  await caret(offset)
  await press('Control+Shift+8')
  assert.equal(await source(), original.replace(paragraph, '- ' + paragraph))
  await reset()
  const grip = '.cm-line:has-text("先在河边") .block-grip'
  const option = (id) => $('.block-menu:visible [data-action="' + id + '"]')
  const cascade = async (n, direction = 1) => {
    const boxes = await $('.block-menu:visible').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { left, top, right, bottom } = node.getBoundingClientRect()
        return { left, top, right, bottom }
      })
    )
    assert.equal(boxes.length, n)
    for (const [i, r] of boxes.entries()) {
      assert(
        r.left >= 0 &&
          r.right <= page.viewportSize().width &&
          r.top >= 0 &&
          r.bottom <= page.viewportSize().height
      )
      if (i) assert(direction === 1 ? boxes[i - 1].right <= r.left : boxes[i - 1].left >= r.right)
    }
  }
  await caret(offset)
  await press('Alt+Enter')
  await $('.block-menu').waitFor()
  await press('ArrowRight')
  await press('ArrowDown')
  await press('ArrowRight')
  await cascade(3)
  await press('ArrowLeft')
  assert(await option('headings').evaluate((b) => b === document.activeElement))
  await press('ArrowLeft')
  await cascade(1)
  await press('Escape')
  await click(grip)
  await option('convert').hover()
  await option('headings').hover()
  await option('h3').waitFor()
  await cascade(3)
  // Cross both a neighbouring row and the space between panels.
  const lastHeading = await option('h6').boundingBox()
  await page.mouse.move(lastHeading.x + 60, lastHeading.y + 14, { steps: 14 })
  await option('h3').hover()
  await shot('cascade')
  assert.equal(await source(), original)
  await action('h3')
  assert.equal(await source(), original.replace(paragraph, '### ' + paragraph))
  await reset()
  await click(grip)
  await option('below').hover()
  await option('headings').hover()
  await option('h5').waitFor()
  await cascade(3)
  await option('indent').hover()
  await option('more').waitFor()
  await cascade(2)
  assert.equal(await option('h5').count(), 0)
  await press('Escape')
  // Put the grip next to the right edge. Children must stay visible to its left.
  await $(grip).evaluate((el) => {
    el.style.left = 'auto'
    el.style.right = '0'
  })
  await click(grip)
  await option('convert').hover()
  await option('headings').hover()
  await option('h1').waitFor()
  await cascade(3, -1)
  await shot('left-cascade')
  await page.mouse.click(12, 12)
  await $('.block-cascade').waitFor({ state: 'detached' })
  await $(grip).evaluate((el) => {
    el.style.left = ''
    el.style.right = ''
  })
  assert.equal(await source(), original)
  await click(grip)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('denied')
    }
  })
  await action('cut')
  await $('.editor-notice:has-text("原内容已保留")').waitFor()
  assert.equal(await source(), original)
  await page.evaluate(() => {
    delete navigator.clipboard.writeText
  })
  await click(grip)
  await action('cut')
  await page.waitForFunction(() => !testView.state.doc.toString().includes('先在河边'))
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), paragraph)
  await reset()
  await click(grip)
  await action('duplicate')
  assert.equal((await source()).split(paragraph).length, 3)
  await reset()
  await click(grip)
  await action('below')
  await action('task')
  assert((await source()).includes('- [ ] 内容'))
  await reset()
  const grid = (id) => click('[data-grid=' + id + ']')
  await $('.grid-table').hover()
  await shot('grid')
  await grid('fit')
  assert.match(await source(), /<!--xmq-grid:/)
  const width = () => $('.grid-table th').evaluateAll((c) => c.map((t) => t.offsetWidth))
  let [a, b] = await width()
  assert(a < b)
  await $('.grid-table').hover()
  await grid('equal')
  ;[a, b] = await width()
  assert(Math.abs(a - b) < 2)
  await click('[data-command=undo]')
  await reset()
  await $('.grid-table').hover()
  await grid('expand')
  await $('.grid-large[open]').waitFor()
  await press('Escape')
  await $('.grid-large').waitFor({ state: 'detached' })
  await click('.grid-block .block-grip')
  await option('table').hover()
  await option('align').hover()
  await option('center').waitFor()
  await cascade(3)
  await shot('table-cascade')
  await action('col')
  assert.equal(await $('.grid-table th').count(), 3)
  await reset()
  await $('.grid-table').hover()
  await grid('settings')
  await action('align')
  await action('center')
  assert.equal(
    await $('.grid-table td')
      .first()
      .evaluate((n) => getComputedStyle(n).textAlign),
    'center'
  )
  const aligned = await source()
  await reset()
  await click('#editorMore')
  await click('#showShortcuts')
  await $('.shortcut-panel[open]').waitFor()
  await press('Escape')
  await $('.shortcut-panel').waitFor({ state: 'detached' })
  assert.equal(await $('#writeStatus').innerText(), '未改动')
  const before = await api('notes/1')
  const preview = await post('notes/1/preview', { source: aligned, version: before.version })
  assert.match((await preview.json()).body, /data-xmq-align="center"/)
  const versions = async () => (await api('notes/1/history')).rows.length
  const initial = await versions()
  const attempt = (title, source = original) =>
    post('notes/1/write', { version: before.version, arrangement: before.arrangement, source, title })
  for (const value of ['', 'a\nb', 'a'.repeat(301), '观察日志'])
    assert.equal((await attempt(value, original + 'updated')).status(), 400)
  assert.equal((await api('notes/1')).source, original)
  await $('#noteTitle').fill('春天的河湾')
  assert.equal(await $('#writeStatus').innerText(), '有修改待保存')
  await press('Control+s')
  await $('#composer').waitFor({ state: 'hidden' })
  await $('article h1:text-is("春天的河湾")').waitFor()
  assert.equal(await versions(), initial)
  assert.equal((await attempt('过期写入')).status(), 409)
  await click('#writeNote')
  await $('#saveNote:enabled').waitFor()
  await $('#noteTitle').fill('春天的河湾 2')
  await click('.cm-content')
  await press('Control+End')
  await page.keyboard.insertText('\n\n四月')
  await click('#saveNote')
  await $('article h1:text-is("春天的河湾 2")').waitFor()
  assert.equal(await versions(), initial + 1)
  const saved = await api('notes/1')
  assert.equal(saved.source, original + '\n\n四月')
  assert.equal((await api('notes?q=' + encodeURIComponent('春天的河湾'))).rows[0].id, 1)
  await click('.node-label[data-id="2"]')
  await $('#saveNote:enabled').waitFor()
  await $('.node-label[data-id="1"]').hover()
  await click('[data-move-id="1"]')
  await $('#panel h3:text-is("春天的河湾 2")').waitFor()
  await page.selectOption('#moveBook', { label: '旅行随笔' })
  assert.equal(await $('#moveFolder').inputValue(), '')
  await click('#panel .primary')
  await $('#crumb:text-is("旅行随笔")').waitFor()
  assert.equal((await api('notes/1')).book, '旅行随笔')
  assert.equal((await api('notes/2')).book, '自然观察')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('about:blank')
  await page.goto(root + '#doc=1')
  await $('article h1:text-is("春天的河湾 2")').waitFor()
  await click('#writeNote')
  await $('#saveNote:enabled').waitFor()
  assert.equal(await $('#noteTitle').inputValue(), saved.title)
  await click('#editorMore')
  await click('#showShortcuts')
  await shot('keys-mobile')
  assert(await $('.shortcut-panel kbd').first().isVisible())
  assert(await $('.shortcut-panel').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
  await press('Escape')
  await click(grip)
  await shot('blocks-mobile')
  await option('convert').click()
  await option('headings').click()
  await option('h6').waitFor()
  await cascade(1)
  await $('.block-menu:visible .menu-back').click()
  await $('.block-menu:visible .menu-back').click()
  await option('convert').waitFor()
  await press('Escape')
  assert(await $('#composer').isVisible())
  assert.deepEqual(errors, [])
  console.log(
    'Shortcuts, block actions, clipboard, table layout, title conflicts, cross-book move and mobile link OK'
  )
} finally {
  await browser.close()
  await instance.dispose()
}
