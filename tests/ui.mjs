import { chromium } from 'playwright'
import { randomBytes } from 'node:crypto'
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createInstance } from './instance.mjs'
import { createFiles, createExports } from './fixtures.mjs'

const instance = await createInstance()
const { dir, root, origin } = instance
let browser
async function main() {
  const password = instance.setup()
  writeFileSync(join(dir, 'projects.json'), JSON.stringify([{ id: 'demo', name: '自然观察' }]))
  await createFiles(dir)
  await createExports(dir)
  // The second test archive omits the outer folder, so preserve its expected name.
  renameSync(join(dir, '1.zip'), join(dir, 'yuque_export.zip'))
  await instance.start()
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1250, height: 810 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401')) errors.push(m.text())
  })
  const sel = (s) => page.locator(s).first(),
    wait = async (s) => sel(s).waitFor(),
    click = (s) => sel(s).click(),
    fill = (s, v) => sel(s).fill(v)
  page.setDefaultTimeout(6000)
  const photo = async (id) => {
    if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, id + '.png') })
  }
  // These scenarios exercise the reader. Switch to it using the visible toolbar.
  async function readMode(target) {
    const button = page.locator('#composer[data-automatic][open] #cancelNote')
    await page.locator(target).first().or(button).first().waitFor()
    if (await button.isVisible()) await button.click()
    await wait(target)
  }
  await page.goto(root)
  await wait('#pass')
  await photo('login')
  await fill('#pass', password)
  await click('#auth .primary')
  await wait('#welcome')
  await photo('welcome')
  await click('#welcome [data-open="import"]')
  await sel('#files').setInputFiles(
    ['实验手册.lakebook', '自然手记.zip', '测试.txt'].map((x) => join(dir, x))
  )
  await click('#panel .primary')
  await wait('.job h3:has-text("已完成")')
  await click('#close')
  await wait('.card:has-text("观鸟记录")')
  await fill('#search', '河边')
  await wait('.count:has-text("1")')
  await readMode('article h1:has-text("观鸟记录")')
  await page.waitForFunction(() => document.querySelector('article img')?.naturalWidth > 0)
  const img = await sel('article img').getAttribute('src')
  assert.equal((await fetch(origin + img)).status, 401)
  await click('#flag')
  await wait('#flag.marked')
  await click('[data-open="edit"]')
  await sel('#project').selectOption('demo')
  await fill('#memo', '仅供整理')
  await click('#panel .primary')
  await wait('.memo:has-text("仅供整理")')
  await page.waitForTimeout(200)
  await photo('library')
  await click('article a:has-text("继续")')
  await readMode('article h1:has-text("索引")')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('#back')
  await click('#menu')
  await click('#nav button:has-text("全部笔记")')
  await wait('.count:has-text("4")')
  await click('.card:has-text("观鸟记录")')
  await readMode('.reading .memo')
  await photo('mobile')
  await click('#menu')
  await click('[data-open="sync"]')
  await wait('#token')
  await click('#close')
  await click('#menu')
  await click('[data-open="account"]')
  const newPass = randomBytes(18).toString('base64url')
  await fill('#old', password)
  await fill('#new', newPass)
  await fill('#confirm', newPass)
  await click('#panel .primary')
  await wait('#toast:has-text("登录密码已更改")')
  await click('#menu')
  await click('#logout')
  await wait('#pass')
  assert.equal((await page.request.get(root + 'api/notes')).status(), 401)
  await photo('mobile-login')
  await fill('#pass', newPass)
  await click('#auth .primary')
  await wait('.count:has-text("4")')
  await click('.card:has-text("观鸟记录")')
  await readMode('.reading .memo')
  await click('#menu')
  await click('#nav button:has-text("自然手记")')
  await wait('.tree-body')
  await click('#levels')
  await click('[data-fold="open"]')
  await click('.node-label:has-text("观鸟记录")')
  await readMode('.reading .crumbs')
  await click('#menu')
  await click('#nav [data-open="projects"]')
  await wait('.project-list button:has-text("自然观察")')
  await click('#close')
  await click('#menu')
  await click('#sidebar [data-open="import"]')
  await sel('#files').setInputFiles(['yuque_export.zip', '0.zip'].map((name) => join(dir, name)))
  await click('#panel .primary')
  await wait('#zipState:has-text("所有压缩包已导入")')
  assert.equal(await page.locator('#zipLog li').count(), 2)
  assert.match(await sel('#zipTotals').innerText(), /新增 3 · 更新 1 · 跳过 2 · 需核对 0/)
  await click('#zipEnd')
  await click('#menu')
  await wait('#nav button:has-text("甲库")')
  assert.deepEqual(errors, [])
  console.log('UI OK')
}

try {
  await main()
} finally {
  await browser?.close()
  await instance.dispose()
}
