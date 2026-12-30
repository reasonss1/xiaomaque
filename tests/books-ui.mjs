import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createInstance } from './instance.mjs'
import { store } from '../store.mjs'

const instance = await createInstance()
let browser, page
const errors = []
async function photo(name) {
  if (process.env.XMQ_SHOTS) await page.screenshot({ path: join(process.env.XMQ_SHOTS, name + '.png') })
}
async function main() {
  const pass = instance.setup()
  const s = store(join(instance.dir, 'data'), 'testing')
  for (const [i, book] of ['设计资料', '学习笔记', '工作记录'].entries()) {
    const title = ['设备接入规范', '研究摘记', '项目共识'][i]
    const body = '这是一篇临时测试笔记。'
    s.save({
      external: 'example' + i,
      origin: '私库新建',
      book,
      folder: '项目文档',
      title,
      source: body,
      plain: body,
      body: '<p>' + body + '</p>',
    })
  }
  s.db.close()
  await instance.start()
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1300, height: 840 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  const el = (selector) => page.locator(selector)
  const click = (selector) => el(selector).click()
  const wait = (selector) => el(selector).waitFor()
  const book = (name) => '.book-item:has(.book-row span:text-is("' + name + '"))'
  const open = (name) => click(book(name) + ' .book-row')
  const menu = async (name, action) => {
    await click(book(name) + ' .book-more')
    await click(book(name) + ' [data-library="' + action + '"]')
  }
  const first = async (name) =>
    page.waitForFunction((n) => document.querySelector('.book-row span')?.textContent === n, name)
  await page.goto(instance.root)
  await page.fill('#pass', pass)
  await click('#auth .primary')
  await wait('#saveNote:enabled')
  await click('[data-library="new"]')
  await page.fill('#libraryName', '工程档案')
  await click('#panel .primary')
  await wait('.tree-title:text-is("工程档案")')
  await click('[data-import-here]')
  assert.equal(await el('#book').inputValue(), '工程档案')
  await click('#close')
  await open('设计资料')
  await wait('#saveNote:enabled')
  await open('设计资料')
  await first('设计资料')
  await wait('#saveNote:enabled')
  await menu('学习笔记', 'pin')
  await first('学习笔记')
  await click(book('学习笔记') + ' .book-more')
  await wait(book('学习笔记') + ' button:text-is("取消置顶")')
  await photo('books-sidebar')
  await page.keyboard.press('Escape')
  await page.reload()
  await first('学习笔记')
  await wait('#saveNote:enabled')
  assert.deepEqual((await el('.book-row span').allTextContents()).slice(0, 2), ['学习笔记', '设计资料'])
  await click('#composer [data-open="move"]')
  assert(await el('#panel .primary').isDisabled())
  await page.selectOption('#moveBook', { label: '工程档案' })
  await page.fill('#moveFolder', '硬件 / 详细设计')
  await wait('#movePreview:has-text("工程档案 → 硬件 / 详细设计 → 设备接入规范")')
  await photo('books-move')
  await click('#panel .primary')
  await wait('.tree-title:text-is("工程档案")')
  await wait('#saveNote:enabled')
  await click('#cancelNote')
  await wait('article .crumbs:has-text("详细设计")')
  await wait(book('设计资料') + ' small:text-is("0")')
  await click('#reader [data-open="move"]')
  await page.selectOption('#moveBook', { label: '学习笔记' })
  await page.waitForFunction(() => document.querySelector('#folderChoices option')?.value === '项目文档')
  await click('#close')
  await menu('工程档案', 'delete')
  await page.fill('#confirmBook', '别的库')
  assert(await el('.trash-submit').isDisabled())
  await page.fill('#confirmBook', '工程档案')
  await click('.trash-submit')
  await el(book('工程档案')).waitFor({ state: 'detached' })
  await wait('#saveNote:enabled')
  await click('[data-library="trash"]')
  await wait('.trash-entry:has-text("工程档案")')
  await click('[data-restore]')
  await wait('.tree-title:text-is("工程档案")')
  await wait('#saveNote:enabled')
  await page.setViewportSize({ width: 375, height: 740 })
  await page.reload()
  await wait('.tree-body')
  await click('.tree-body [data-id="1"]')
  await wait('#saveNote:enabled')
  await click('#composer [data-open="move"]')
  await page.selectOption('#moveBook', { label: '工作记录' })
  await page.fill('#moveFolder', '接口设计')
  await photo('books-phone')
  assert(await el('#modal').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await click('#panel .primary')
  await wait('#composer[open] #saveNote:enabled')
  await wait('#crumb:text-is("工作记录")')
  await click('#cancelNote')
  await wait('article .crumbs:has-text("接口设计")')
  await click('#back')
  await click('#menu')
  await menu('学习笔记', 'pin')
  await first('设计资料')
  assert.deepEqual(errors, [])
  console.log(
    'Library creation, visit order, pinning, directory selection, desktop and mobile moves, trash and restore OK'
  )
}
try {
  await main()
} catch (error) {
  if (page) await photo('books-error')
  console.error(errors)
  throw error
} finally {
  await browser?.close()
  await instance.dispose()
}
