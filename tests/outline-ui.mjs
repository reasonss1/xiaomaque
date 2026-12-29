import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { createInstance } from './instance.mjs'
import { outlineFiles } from './fixtures.mjs'

const instance = await createInstance()
const { dir, root, origin } = instance
let browser, page
const shot = async (id) => {
  if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, id + '.png') })
}
async function main() {
  const password = instance.setup()
  fs.writeFileSync(join(dir, 'projects.json'), JSON.stringify([{ id: 'demo', name: '自然观察' }]))
  await outlineFiles(dir)
  await instance.start()
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1330, height: 830 }, locale: 'zh-CN' })
  const errors = [],
    sent = []
  let ongoing = 0,
    maxOngoing = 0,
    fail = true,
    started = false
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|502/.test(m.text())) errors.push(m.text())
  })
  const sel = (s) => page.locator(s).first(),
    wait = async (s) => sel(s).waitFor(),
    click = (s) => sel(s).click(),
    fill = (s, v) => sel(s).fill(v)
  const photo = shot
  const select = async (files) => {
    await click('#sidebar [data-open="import"]')
    await sel('#files').setInputFiles(files.map((f) => dir + '/' + f))
    await click('#panel .primary')
  }
  const readApi = async (path) => (await page.request.get(root + 'api/' + path)).json()
  page.setDefaultTimeout(10000)
  assert.equal((await fetch(root + 'api/tree?book=x')).status, 401)
  await page.route('**/api/upload', async (route) => {
    const names = Array.from(
      route
        .request()
        .postDataBuffer()
        .toString('latin1')
        .matchAll(/filename="(batch-(\d+).zip)"/g),
      (r) => Number(r[2])
    )
    sent.push(names)
    ongoing++
    maxOngoing = Math.max(maxOngoing, ongoing)
    try {
      if (fail && names[0] === 3) {
        fail = false
        return await route.fulfill({ status: 502, body: 'testing' })
      }
      if ((await readApi('overview')).running) errors.push('overlapping jobs')
      await route.continue()
    } finally {
      ongoing--
    }
  })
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
  const parts = Array.from({ length: 20 }, (_, i) => 'batch-' + String(i + 1).padStart(2, '0') + '.zip')
  await select(parts.slice().reverse())
  await wait('#zipResume:visible')
  assert.deepEqual(sent, [[1], [2], [3]])
  assert.equal(await sel('#zipName').innerText(), parts[2])
  await photo('paused')
  await click('#zipResume')
  await sel('#zipState:has-text("所有压缩包已导入")').waitFor({ timeout: 89000 })
  assert.equal(maxOngoing, 1)
  assert.deepEqual(sent, [[1], [2], [3], ...parts.slice(2).map((_, i) => [i + 3])])
  assert.equal((await readApi('overview')).total, 418)
  console.log('20 ZIP serial + HTTP interruption and retry OK')
  await click('#zipEnd')
  await click('#nav button:has-text("示例库1")')
  await wait('.tree-body .node-label')
  assert.equal(await page.locator('.tree-body [data-id]').count(), 397)
  assert.equal(await page.locator('.tree-body .directory:has-text("重名")').count(), 1)
  assert.equal(await page.locator('.tree-body [data-id]:has-text("重名")').count(), 2)
  await click('.tree-body [data-id]:has-text("第一章")')
  await readMode('article h1:has-text("第一章")')
  const patchPath = await sel('article a:has-text("下载补丁")').getAttribute('href')
  const patch = await page.request.get(origin + patchPath)
  assert.equal(patch.status(), 200)
  assert(patch.headers()['content-disposition'].startsWith('attachment'))
  assert.equal(await patch.text(), 'mock patch')
  assert.equal((await fetch(origin + patchPath)).status, 401)
  console.log('patch download and access OK')

  await click('#levels')
  await click('[data-fold="open"]')
  await click('.tree-body [data-id]:has-text("最后一层")')
  await readMode('article h1:has-text("最后一层")')
  assert.equal(await page.locator('.crumbs button').count(), 6)
  await photo('tree')
  await click('#levels')
  await click('[data-fold="close"]')
  await click('.crumbs button:has-text("四级")')
  await wait('.tree-body .chosen:visible')
  await click('#levels')
  await click('[data-mode="list"]')
  await wait('.card')
  await click('[data-mode="tree"]')
  await wait('.tree-body')
  await fill('#search', '最后一层')
  await wait('.card:has-text("最后一层")')
  await readMode('article h1:has-text("最后一层")')
  await click('.crumbs button:has-text("五级")')
  await wait('.tree-body .chosen:visible')
  assert.equal(await sel('#search').inputValue(), '')
  await click('#nav button:has-text("示例库2")')
  await wait('.tree-title:has-text("示例库2")')
  assert.equal(await page.locator('.tree-body [data-id]').count(), 2)
  await click('#nav button:has-text("示例库1")')
  await wait('.tree-title:has-text("示例库1")')
  console.log('tree path, depth 5, book scoping, collision, search, breadcrumb OK')
  await select(['Yuque-Tree.json'])
  await wait('#modalTitle:has-text("目录已更新")')
  await wait('#panel .memo:has-text("418")')
  await click('#close')
  await wait('.tree-head b[title*="索引"]')
  await click('#levels')
  await click('[data-fold="open"]')
  const hit = page.locator('.tree-body > ul > li > .node-row')
  assert.deepEqual(
    await hit.evaluateAll((els) =>
      els.map((e) => e.querySelector('.node-label span').textContent.split(' · ')[0])
    ),
    ['重名', '重名', '第一章', '其他']
  )
  assert.equal(await hit.nth(0).locator('.twist').count(), 0)
  assert.equal(await hit.nth(1).locator('.twist').count(), 1)
  const o = await readApi('overview')
  assert.deepEqual(
    o.books.map((b) => b.book),
    ['示例库3', '示例库1', '示例库2']
  )
  // The TITLE nodes are in book 1, appearing after the last DOC in book 3.
  const noteLabel = '.node-label span:text-is("文档 200")'
  await click(noteLabel)
  await readMode('article h1:text-is("文档 200")')
  const r = await page.evaluate(() => {
    window.chosenArticle = document.querySelector('article')
    const el = document.querySelector('#reader')
    el.scrollTop = 446
    return el.scrollTop
  })
  assert.equal(r, 446)
  let gets = 0
  page.on('request', (req) => {
    if (req.url().includes('/api/notes/')) gets++
  })
  await click('#levels')
  await click('[data-fold="close"]')
  assert.equal(await page.locator('.tree-body ul[data-group]:visible').count(), 0)
  await click('#notes [data-locate]')
  await wait('.node-label.chosen span:text-is("文档 200")')
  const center = await page.evaluate(() => {
    const rect = document.querySelector('#notes .chosen').getBoundingClientRect(),
      b = document.querySelector('.tree-body').getBoundingClientRect()
    return [
      Math.abs((rect.top + rect.bottom - b.top - b.bottom) / 2),
      window.chosenArticle === document.querySelector('article'),
      document.querySelector('#reader').scrollTop,
    ]
  })
  assert(center[0] < 2)
  assert(center[1])
  assert.equal(center[2], 446)
  assert.equal(gets, 0)
  await click('#levels')
  await click('[data-fold="2"]')
  await click('#levels')
  await click('[data-fold="open"]')
  await click('#levels')
  await click('[data-fold="close"]')
  assert.equal(await sel('#reader').evaluate((el) => el.scrollTop), 446)
  assert.equal(gets, 0)
  await fill('#search', '文档 200')
  await wait('.card:has-text("文档 200")')
  await readMode('article h1:text-is("文档 200")')
  await page.waitForTimeout(240)
  gets = 0
  await page.evaluate(() => {
    window.chosenArticle = document.querySelector('article')
    document.querySelector('#reader').scrollTop = 522
  })
  await click('#notes [data-locate]')
  await wait('.tree-body .node-label.chosen:visible')
  assert.equal(gets, 0)
  assert(await page.evaluate(() => window.chosenArticle === document.querySelector('article')))
  assert.equal(await sel('#reader').evaluate((el) => el.scrollTop), 522)
  assert.equal(await sel('#search').inputValue(), '')
  await click('#levels')
  await click('[data-fold="close"]')
  await page.waitForTimeout(280)
  await page.reload()
  await readMode('article h1:text-is("文档 200")')
  assert.equal(await page.locator('.tree-body ul[data-group]:visible').count(), 0)
  assert.equal(await sel('#reader').evaluate((el) => el.scrollTop), 522)
  await click('#levels')
  await click('[data-fold="open"]')
  await click('#nav button:has-text("示例库2")')
  await wait('.tree-title:has-text("示例库2")')
  await click('#levels')
  await click('[data-fold="close"]')
  await click('#nav button:has-text("示例库1")')
  await wait('.tree-title:has-text("示例库1")')
  await readMode('article h1:text-is("文档 200")')
  assert.equal(await page.locator('.tree-body ul[data-group]:visible').count(), 7)
  await photo('focused')
  console.log(
    'index order, focused centering, search, unchanged reader DOM/scroll, no extra detail requests, session state OK'
  )

  await click('.node-label:has-text("分支测试")')
  await readMode('article h1:has-text("分支测试")')
  await click('.node-label:has-text("最后一层")')
  await readMode('.crumbs button:has-text("目录 / 三级")')
  assert.equal(await page.locator('.crumbs button').count(), 6)
  await page.setViewportSize({ width: 390, height: 844 })
  await readMode('article h1:has-text("最后一层")')
  await photo('phone')
  await page.evaluate(() => (document.querySelector('#reader').scrollTop = 472))
  await click('.mobile-locate button')
  await wait('.tree-body .chosen:visible')
  await click('.tree-body .chosen')
  assert.equal(await sel('#reader').evaluate((e) => e.scrollTop), 472)
  await page.evaluate(() => (document.querySelector('#reader').scrollTop = 0))

  await click('.crumbs button:has-text("目录 / 三级")')
  await wait('.tree-body .chosen:visible')
  await photo('phone-tree')
  await click('.node-label:has-text("第一章")')
  await readMode('article h1:has-text("第一章")')
  await click('#back')
  await wait('.tree-body')
  assert.equal((await readApi('overview')).total, 418)
  assert.deepEqual(errors, [])
  console.log('indexed tree, slash, sibling order, mixed doc-parent, phone OK')
}
try {
  await main()
} finally {
  await browser?.close()
  await instance.dispose()
}
