import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createInstance } from './instance.mjs'
import { store } from '../store.mjs'

const instance = await createInstance()
let browser
try {
  const pass = instance.setup()
  const s = store(join(instance.dir, 'data'), 'testing')
  const sample = [
    '## 低轨卫星观测',
    '',
    '日落后四十分钟，沿西南方向寻找缓慢移动的亮点。',
    '',
    '> 入夜前确认方位，避开路灯直射。',
    '',
    '| 时间 | 方向 | 仰角 |',
    '| --- | --- | --- |',
    '| 19:24 | 西南 | 18° |',
    '| 19:27 | 正南 | 42° |',
    '',
    '### 记录方式',
    '',
    '用 `altitude` 记录仰角，参考 [观测指南](https://example.org)。',
    '',
    '```js',
    'const visible = altitude > 15',
    '```',
  ].join('\n')
  for (const [i, title] of [
    '星图与坐标系',
    '镜头与曝光',
    '春季候鸟名录',
    '四月拍摄计划',
    '入夜前的准备',
    '猎户座大星云',
    '观测日志',
  ].entries()) {
    s.save({
      external: 'demo' + i,
      origin: 'file',
      book: ['天文手册', '摄影笔记', '自然观察', '旅行计划'][i] || '星空观测',
      title,
      folder: '野外记录',
      source: sample,
      plain: '夜空观测与记录',
      body: '<h2>低轨卫星观测</h2><p>夜空观测与记录</p>',
    })
  }
  s.db.close()
  await instance.start()
  browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: { width: 1350, height: 850 },
    locale: 'zh-CN',
    colorScheme: 'light',
  })
  const page = await context.newPage()
  const errors = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith(instance.root)) errors.push('external request')
  })
  const el = (q) => page.locator(q)
  const click = (q) => el(q).click()
  const theme = async (id) => page.waitForFunction((v) => document.documentElement.dataset.theme === v, id)
  const choose = async (id) => {
    await click('[data-choice="' + id + '"]')
    await theme(id)
  }
  const fits = async () => assert(await el('#modal').evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  const photo = async (name) => {
    if (!process.env.XMQ_SHOTS) return
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(process.env.XMQ_SHOTS, 'theme-' + name + '.png') })
  }
  await page.goto(instance.root)
  await theme('indigo')
  await el('#pass').waitFor()
  const other = await page.context().newPage()
  await other.goto(instance.root)
  await other.locator('#pass').waitFor()
  await click('#login .theme-launch')
  assert.equal(await el('#panel [data-open]').count(), 0)
  assert.equal(await el('.theme-card').count(), 6)
  await choose('paper')
  await other.waitForFunction(() => document.documentElement.dataset.theme === 'paper')
  await other.close()
  await click('#close')
  await page.reload()
  await theme('paper')
  await page.fill('#pass', pass)
  await click('#auth .primary')
  await el('#saveNote:enabled').waitFor()
  await click('.book-row:has-text("星空观测")')
  await el('#saveNote:enabled').waitFor()
  await click('[data-open="account"]')
  await click('.settings-tabs [data-open="appearance"]')
  await choose('indigo')
  await fits()
  await photo('picker')
  await click('#close')
  for (const id of ['indigo', 'jade', 'paper', 'code', 'nord', 'neon']) {
    await click('#sidebar .theme-launch')
    await choose(id)
    assert.equal(await el('.theme-card[aria-pressed=true]').count(), 1)
    await click('#close')
    await el('#saveNote:enabled').waitFor()
    await photo(id)
    const contrast = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      function luminance(name) {
        const hex = style
          .getPropertyValue('--' + name)
          .trim()
          .slice(1)
        const expanded =
          hex.length === 3
            ? hex
                .split('')
                .map((x) => x + x)
                .join('')
            : hex
        const parts = expanded
          .match(/../g)
          .map((x) => parseInt(x, 16) / 255)
          .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
      }
      return Math.min(
        ...['ink', 'muted', 'accent'].flatMap((fg) =>
          ['surface', 'sidebar', 'side'].map((bg) => {
            const a = luminance(fg),
              b = luminance(bg)
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
          })
        )
      )
    })
    assert(contrast >= 4.5, id + ' ' + contrast)
  }
  await click('#editorMore')
  await click('[data-view=write]')
  await el('.cm-content').click()
  await page.keyboard.insertText('草稿测试')
  const draft = await el('.cm-content').innerText()
  assert(draft.includes('草稿测试'))
  await click('#sidebar .theme-launch')
  await click('.theme-follow')
  await theme('paper')
  await page.emulateMedia({ colorScheme: 'dark' })
  await theme('neon')
  await click('#close')
  assert.equal(await el('.cm-content').innerText(), draft)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await el('body').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)')
  await page.emulateMedia({ media: 'screen' })
  await page.setViewportSize({ width: 375, height: 742 })
  await click('#menu')
  await click('#sidebar .theme-launch')
  await fits()
  await photo('mobile')
  await choose('nord')
  await page.emulateMedia({ colorScheme: 'light' })
  await theme('nord')
  assert.equal(await el('.theme-follow').getAttribute('aria-checked'), 'false')
  const isolated = await browser.newPage({ viewport: { width: 320, height: 610 } })
  await isolated.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Disabled', 'SecurityError')
      },
    })
  })
  await isolated.goto(instance.root)
  await isolated.click('#login .theme-launch')
  await isolated.click('[data-choice=neon]')
  assert.equal(await isolated.locator('html').getAttribute('data-theme'), 'neon')
  assert.match(await isolated.locator('.theme-notice').textContent(), /仅在此标签页/)
  await isolated.close()
  assert.deepEqual(errors, [])
  console.log('Six palettes, contrast, system changes, persistence, print, unsaved text and mobile dialog OK')
} finally {
  await browser?.close()
  await instance.dispose()
}
