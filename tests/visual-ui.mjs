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
  const original = '# 观察笔记\n\n准备出发。'
  db.save({
    external: 'demo',
    origin: 'file',
    book: '自然观察',
    folder: '观鸟笔记',
    title: '河湾的一天',
    source: original,
    plain: '准备出发。',
    body: '<h1>观察笔记</h1><p>准备出发。</p>',
  })
  db.db.close()
  await instance.start()
  const { root, origin } = instance
  const page = await browser.newPage({
    viewport: { width: 1460, height: 970 },
    locale: 'zh-CN',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith(root)) errors.push('external request')
  })
  const $ = (q) => page.locator(q)
  const click = (q) => $(q).click()
  const press = (key) => page.keyboard.press(key)
  const paste = async (text) => {
    await page.evaluate((text) => navigator.clipboard.writeText(text), text)
    await press('Control+v')
  }
  const source = () => page.evaluate(() => testView.state.doc.toString())
  const text = () => $('.cm-content').innerText()
  const caret = (anchor, head = anchor) =>
    page.evaluate(
      (range) => {
        testView.dispatch({ selection: range, scrollIntoView: true })
        testView.focus()
      },
      { anchor, head }
    )
  const open = async () => {
    await page.goto(root)
    await $('#saveNote:enabled').waitFor()
    await page.evaluate(async () => {
      const { viewFor } = await import('./vendor/editor.js')
      globalThis.testView = viewFor(document.querySelector('.cm-editor'))
    })
    assert.equal(await $('[data-view]:visible').count(), 0)
    assert.equal(await $('#renderDraft').isVisible(), false)
    assert.equal(await $('#writeStatus').innerText(), '未改动')
  }
  const shot = async (name) => {
    if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, name + '.png') })
  }
  const md = [
    '# 清晨的河湾',
    '',
    '日出前到达 **芦苇荡**，沿着河岸慢慢走。带上 `8×42` 望远镜。',
    '',
    '> 站在步道上观察，给鸟儿留出足够的距离。',
    '',
    '## 沿途记录',
    '',
    '- 清晨，*白鹭* 飞过浅滩。',
    '- 午后，在柳树旁听见了 **翠鸟** 的叫声。',
    '',
    '| 地点 | 鸟种 | 数量 |',
    '| --- | --- | --- |',
    '| 浅滩 | **白鹭** | 3 |',
    '| 河湾 | 翠鸟 | 1 |',
    '',
    '## 回家后',
    '',
    '- [x] 整理照片',
    '- [ ] 对照 [观鸟手册](https://example.org/field) 核实记录',
    '',
    '保留这段<!-- inline -->说明。~~暂定~~',
    '<!-- metadata -->',
    '',
    '```js',
    'const sample = "**原样**"',
    '```',
  ].join('\n')
  const headers = { Origin: origin, 'X-Library': '1' }
  assert((await page.request.post(root + 'api/login', { headers, data: { pass } })).ok())
  await open()
  assert.equal(await source(), original)
  await press('Home')
  await page.keyboard.insertText('春季')
  assert.equal(await source(), original.replace('观察笔记', '春季观察笔记'))
  await press('Control+z')
  assert.equal(await source(), original)
  await caret(original.length)
  await paste('## 新段落\n\n附加内容')
  assert.equal(await source(), original + '\n\n## 新段落\n\n附加内容')
  assert.equal(await $('.cm-header-2').innerText(), '新段落')
  await press('Control+z')
  assert.equal(await source(), original)
  await click('#editorMore')
  await press('Escape')
  assert(!(await $('#viewChoices').isVisible()))
  assert(await $('#composer').isVisible())
  await click('.cm-header-1')
  await press('Control+a')
  await paste(md)
  await $('.cm-header-2').first().waitFor()
  assert.equal(await source(), md)
  await press('Control+z')
  assert.equal(await source(), original)
  await press('Control+Shift+z')
  assert.equal(await source(), md)
  const formatted = async () => {
    const visible = await text()
    assert.doesNotMatch(visible, /# |<!--|metadata|inline|https:|\[ |^> |^\- |\*\*芦苇荡|\*白鹭|`|~~/m)
    assert.match(visible, /保留这段说明/)
    assert.match(visible, /\*\*原样\*\*/)
    assert.equal(await $('.cm-link').innerText(), '观鸟手册')
    assert.equal(await $('.cm-strong').first().innerText(), '芦苇荡')
    assert.equal(await $('.cm-code').innerText(), '8×42')
    assert.equal(await $('.visual-task').count(), 2)
    assert.equal(await $('.grid-table tr').count(), 3)
    assert.equal(await $('.grid-table .cm-strong').innerText(), '白鹭')
  }
  await caret(3)
  await formatted()
  await page.evaluate(() => (testView.scrollDOM.scrollTop = 0))
  await shot('visual')
  await click('.grid-table td:has(.cm-strong)')
  assert.equal(await $('.grid-input').inputValue(), '白鹭')
  await $('.grid-input').fill('苍鹭')
  await press('Enter')
  assert.equal(await source(), md.replace('**白鹭**', '**苍鹭**'))
  await click('[data-command=undo]')
  assert.equal(await source(), md)
  const start = md.indexOf('芦苇荡')
  await caret(start, start + 3)
  await press('Control+b')
  assert.equal(await source(), md.replace('**芦苇荡**', '芦苇荡'))
  await press('Control+z')
  await caret(start + 1)
  await formatted()
  await page.keyboard.insertText('新')
  assert.equal(await source(), md.replace('芦苇荡', '芦新苇荡'))
  await press('Control+z')
  await caret(start + 5)
  await press('Backspace')
  assert.equal(await source(), md.replace('芦苇荡', '芦苇'))
  await press('Control+z')
  await $('.visual-task').last().click()
  assert.equal(await source(), md.replace('[ ]', '[x]'))
  await click('[data-command=undo]')
  assert.equal(await source(), md)
  await click('#editorMore')
  await click('[data-view=write]')
  assert.match(await text(), /<!-- metadata -->/)
  assert.match(await text(), /\*\*芦苇荡\*\*/)
  await click('#backToText')
  await formatted()
  await press('Control+a')
  await paste('```markdown\n# 小标题\n\n**内容**\n```')
  assert.equal(await source(), '# 小标题\n\n**内容**')
  assert.equal(await $('.cm-header-1').innerText(), '小标题')
  await press('Control+z')
  assert.equal(await source(), md)
  await press('Control+a')
  await page.evaluate(() => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/markdown', '## 测试标题\n普通文字')
    clipboardData.setData('text/plain', 'fallback')
    testView.contentDOM.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    )
  })
  assert.equal(await source(), '## 测试标题\n普通文字')
  await press('Control+z')
  assert.equal(await source(), md)
  await caret(md.indexOf('const sample'))
  await paste('# 代码示例\n')
  assert.match(await text(), /# 代码示例/)
  await press('Control+z')
  assert.equal(await source(), md)
  await caret(md.indexOf('<!-- metadata'))
  await press('Delete')
  assert.equal(await source(), md)
  await click('#saveNote')
  await $('#composer').waitFor({ state: 'hidden' })
  assert.equal((await (await page.request.get(root + 'api/notes/1')).json()).source, md)
  await open()
  await formatted()
  await page.setViewportSize({ width: 390, height: 844 })
  await $('.cm-header-1').waitFor()
  await click('.cm-header-1')
  await formatted()
  await shot('visual-mobile')
  await click('#editorMore')
  assert(!(await $('[data-view=split]').isVisible()))
  await click('[data-view=preview]')
  await $('#renderDraft h1').waitFor()
  await click('#backToText')
  assert.equal(await source(), md)
  assert.equal(await $('#writeStatus').innerText(), '未改动')
  assert.deepEqual(errors, [])
  console.log(
    'Visual paste, cursor, task, metadata, code, undo, source, save, mobile and offline rendering OK'
  )
} finally {
  await browser.close()
  await instance.dispose()
}
