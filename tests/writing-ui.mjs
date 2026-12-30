import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { createInstance } from './instance.mjs'
import { writingFiles } from './fixtures.mjs'

const instance = await createInstance()
const { dir, root, origin } = instance
let browser, page
const shot = async (id) => {
  if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, id + '.png') })
}
async function main() {
  const password = instance.setup()
  fs.writeFileSync(join(dir, 'projects.json'), JSON.stringify([{ id: 'demo', name: '自然观察' }]))
  await writingFiles(dir)
  await instance.start()
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1536, height: 920 }, locale: 'zh-CN' })
  page.setDefaultTimeout(7200)
  const errors = [],
    external = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|409/.test(m.text())) errors.push(m.text().slice(0, 180))
  })
  await page.route('**/*', (r) => {
    if (
      !r
        .request()
        .url()
        .startsWith(origin + '/')
    ) {
      external.push('external call')
      return r.abort()
    }
    return r.continue()
  })
  const sel = (s) => page.locator(s).first(),
    wait = (s) => sel(s).waitFor(),
    click = (s) => sel(s).click(),
    fill = (s, v) => sel(s).fill(v)
  const api = async (u) => (await page.request.get(root + 'api/' + u)).json()
  const post = async (u, data) =>
    page.request.post(root + 'api/' + u, { data, headers: { Origin: origin, 'X-Library': '1' } })
  const upload = async (n) => {
    const response = await page.request.post(root + 'api/upload', {
      headers: { Origin: origin, 'X-Library': '1' },
      multipart: { files: fs.createReadStream(dir + '/test-' + n + '.zip') },
    })
    assert.equal(response.status(), 200)
    let result
    for (let i = 0; i < 80; i++) {
      result = await api('overview')
      if (!result.running) break
      await page.waitForTimeout(120)
    }
    assert(!result.running)
    assert.equal(result.history[0].failed, 0)
    return result
  }
  const editor = async () => {
    await click('#writeNote')
    await wait('#composer .cm-editor')
    await wait('#saveNote:enabled')
    if (page.viewportSize().width > 760) {
      await click('#editorMore')
      await click('[data-view=split]')
    }
    await page.evaluate(async () => {
      const { viewFor } = await import('./vendor/editor.js')
      globalThis.testView = viewFor(document.querySelector('.cm-editor'))
    })
  }
  const cm = (fn) => page.evaluate(fn)
  for (const u of ['notes/1/history', 'notes/1/export/md', 'notes/1/export/zip'])
    assert.equal((await fetch(root + 'api/' + u)).status, 401)
  // These scenarios exercise the reader. Switch to it using the visible toolbar.
  async function readMode(target) {
    const button = page.locator('#composer[data-automatic][open] #cancelNote')
    await page.locator(target).first().or(button).first().waitFor()
    if (await button.isVisible()) await button.click()
    await wait(target)
  }
  await page.goto(root)
  await fill('#pass', password)
  await click('#auth .primary')
  await wait('#welcome')
  assert.equal((await upload(1)).total, 3)
  const id = (await api('notes?q=' + encodeURIComponent('普通段落'))).rows[0].id,
    url = 'notes/' + id
  const orig = await api(url)
  const src = fs.readFileSync(dir + '/expected1.md', 'utf8')
  assert(orig.source === src, 'original must match bytes including embedded NUL')
  const noChange = await post(url + '/write', { version: orig.version, source: orig.source })
  assert.deepEqual(await noChange.json(), { changed: false })
  assert.equal((await api(url + '/history')).rows.length, 1)
  await post(url, { memo: '仅测试整理备注', project: 'demo', flag: true })
  await page.reload()
  await click('#nav button:has-text("验证库")')
  await wait('.tree-body')
  await click('#levels')
  await click('[data-fold="open"]')
  await click('.tree-body [data-id="' + id + '"]')
  await readMode('article h1:text-is("记录")')
  await page.waitForFunction(() => document.querySelector('article img')?.naturalWidth > 0)
  assert.equal(await page.locator('#pageToc [data-heading]').count(), 7)
  await shot('reading')
  await click('[data-heading="2"]')
  await wait('[data-heading="2"].current')
  await page.evaluate(() => {
    document.querySelector('#reader').scrollTop = 0
  })
  await wait('[data-heading="0"].current')
  await click('#hideOutline')
  await wait('#showOutline[aria-expanded="false"]')
  await click('#showOutline')
  await wait('#pageToc:visible')
  await click('.toc-modes [data-toc="aux"]')
  assert.equal(await page.locator('#pageToc .auxiliary').count(), 1)
  await editor()
  assert(await cm(() => testView.state.doc.toString().includes('\x00保留')))
  await shot('editing')
  await click('#saveNote')
  assert.equal((await api(url + '/history')).rows.length, 1)
  await editor()
  await cm(() => testView.dispatch({ selection: { anchor: testView.state.doc.line(3).from + 2 } }))
  await sel('#headingLevel').selectOption('h2')
  assert.equal(await cm(() => testView.state.doc.line(3).text), '## 普通段落')
  await click('[data-command=undo]')
  assert.equal(await cm(() => testView.state.doc.line(3).text), '普通段落')
  await click('[data-command=redo]')
  await wait('#renderDraft h2:text-is("普通段落")')
  await page.waitForFunction(() => document.querySelector('#renderDraft img')?.naturalWidth > 0)
  for (const cmd of ['bold', 'bullets', 'numbers', 'quote', 'link', 'code', 'block', 'table']) {
    await cm(() => testView.dispatch({ selection: { anchor: testView.state.doc.line(7).from + 1 } }))
    const before = await cm(() => testView.state.doc.toString())
    await click('[data-command="' + cmd + '"]')
    assert(before !== (await cm(() => testView.state.doc.toString())), cmd)
    await click('[data-command=undo]')
    assert(before === (await cm(() => testView.state.doc.toString())), cmd + ' undo')
  }
  page.once('dialog', (d) => d.dismiss())
  await click('#cancelNote')
  await wait('#composer[open]')
  await cm(() =>
    testView.dispatch({ changes: { from: testView.state.doc.line(7).from, insert: '私库修改关键字' } })
  )
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await wait('#pageToc button:text-is("普通段落")')
  const manual = await api(url)
  assert(manual.source.includes('私库修改关键字'))
  assert(manual.source.includes('<./素材 文件.assets/示 例.png?width=20>'))
  assert(!manual.source.includes('/library/api'))
  assert.equal(manual.memo, '仅测试整理备注')
  assert.equal((await api('notes?q=' + encodeURIComponent('私库修改关键字'))).total, 1)
  assert.equal((await post(url + '/write', { version: orig.version, source: '另一页旧版本' })).status(), 409)
  assert.equal(
    (await post(url + '/write', { version: manual.version, source: '只剩文字' }).then((r) => r.json()))
      .removed,
    2
  )
  assert.equal((await api(url + '/history')).rows.length, 2)
  console.log(
    'Markdown, no-op, formatting, undo/redo, preview, cancel, Ctrl+S, search, conflict, TOC, resource guard OK'
  )
  await click('#exportNote')
  await wait('#downloads[open]')
  const download = async (fmt) => {
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      click('#downloads a[href$="/' + fmt + '"]'),
    ])
    return fs.readFileSync(await dl.path())
  }
  const md = await download('md')
  assert.equal(md.toString(), manual.source)
  const buf = await download('zip')
  const zip = await JSZip.loadAsync(buf, { checkCRC32: true })
  const paths = Object.keys(zip.files)
  assert.equal(paths.length, 3)
  const png = paths.find((x) => x.endsWith('.png'))
  assert(png.endsWith('素材 文件.assets/示 例.png'))
  assert((await zip.file(png).async('nodebuffer')).length > 30)
  assert.equal(await zip.file('附录/示例.patch').async('string'), 'example-patch')
  assert.equal(await zip.file('正文/记录.md').async('string'), manual.source)
  await click('#downloads .modalhead button')
  await click('.node-row:has([data-id="' + id + '"]) .tree-more')
  await wait('#downloads[open]')
  await page.evaluate(() => {
    window.print = () => {
      window.printAsked = true
    }
  })
  await click('#printPage')
  await page.waitForFunction(() => window.printAsked)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await sel('#paper').isVisible(), true)
  assert.equal(await sel('#shell').isVisible(), false)
  const paper = await sel('#paper').innerText()
  assert(paper.includes('私库修改关键字') && !paper.includes('仅测试整理备注') && !paper.includes('其他记录'))
  const pdf = await page.pdf({ format: 'A4' })
  assert(pdf.length > 5000)
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.emulateMedia({ media: 'screen' })
  console.log('download md, referenced ZIP bytes, original relative path, tree export, print layout & PDF OK')
  assert.equal((await upload(2)).history[0].updated, 1)
  const reimport = await api(url)
  assert.equal(reimport.source, manual.source)
  assert.equal(reimport.flag, 1)
  assert.equal((await api(url + '/history')).rows.length, 3)
  assert.equal((await api(url + '/history/source')).source, fs.readFileSync(dir + '/expected2.md', 'utf8'))
  assert.equal((await api(url + '/history')).active, manual.edition)
  await page.reload()
  await readMode('article h1:text-is("记录")')
  await click('#historyNote')
  await wait('#difference .plus')
  await shot('history')
  await sel('#selectVersion').selectOption('source')
  await wait('#restore:enabled')
  page.once('dialog', (d) => d.accept())
  await click('#restore')
  await readMode('.prose p:text-is("再导入的文字")')
  assert.equal((await api(url)).source, fs.readFileSync(dir + '/expected2.md', 'utf8'))
  assert.equal((await api(url + '/history')).rows.length, 4)
  const restored = await api(url)
  const before = restored.version
  const saves = await Promise.all(
    ['第一次', '第二次'].map((txt) =>
      post(url + '/write', { source: restored.source + '\n\n' + txt, version: before })
    )
  )
  assert.deepEqual(saves.map((r) => r.status()).sort(), [200, 409])
  assert.equal((await api(url + '/history')).rows.length, 5)
  console.log('re-import preservation, diff, restoration, true concurrent requests OK')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await wait('.tree-body')
  await click('.node-label:has-text("没有小节")')
  await readMode('article h1:text-is("没有小节")')
  await click('#showOutline')
  await wait('.toc-links p:has-text("设为标题")')
  await shot('mobile-toc')
  await click('#hideOutline')
  await shot('mobile-read')
  await editor()
  await shot('mobile-editor')
  await cm(() => testView.dispatch({ selection: { anchor: testView.state.doc.line(1).from + 1 } }))
  await sel('#headingLevel').selectOption('h3')
  await click('#editorMore')
  await click('[data-view="preview"]')
  await wait('#renderDraft h3:text-is("段落导航")')
  await click('#saveNote')
  await page.waitForSelector('#composer', { state: 'hidden' })
  await wait('article h3:text-is("段落导航")')
  await click('#showOutline')
  await wait('.toc-links button:text-is("段落导航")')
  await click('.toc-links button:text-is("段落导航")')
  await click('#exportNote')
  await wait('#downloads[open]')
  await shot('mobile-download')
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  console.log('mobile editing, preview, TOC drawer, export, no external requests OK')
}
try {
  await main()
} finally {
  await browser?.close()
  await instance.dispose()
}
