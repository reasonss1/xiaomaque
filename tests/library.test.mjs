import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createFiles } from './fixtures.mjs'
import os from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { store } from '../store.mjs'
import { uploadFiles } from '../import-files.mjs'
import { synchronize, jobs, api } from '../sync.mjs'
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'library-'))
const key = randomBytes(48).toString('hex')
const s = store(tmp, key)
const work = jobs(s)
test('导入 zip、图片、lakebook、中文文本、全文搜索和重复导入', async () => {
  await createFiles(tmp)
  const files = ['自然手记.zip', '实验手册.lakebook', '测试.txt'].map((name) => ({
    name,
    path: join(tmp, name),
  }))
  const start = () => work.start('test', (j) => uploadFiles(s, files, {}, j)).done
  await start()
  assert.equal(s.stats().total, 4, JSON.stringify(s.history()))
  assert.equal(s.list({ q: '河边 麻雀' }).total, 1)
  assert.equal(s.list({ q: '采集方式' }).rows[0].folder, '实验')
  const a = s.db.prepare("SELECT body FROM docs WHERE title='观鸟记录'").get()
  assert.match(a.body, /img src="\/library\/api\/media\//)
  assert.match(a.body, /#external=/)
  s.db.prepare('UPDATE docs SET flag=1 WHERE id=1').run()
  await start()
  assert.equal(s.history()[0].skipped, 4)
  assert.equal(s.stats().flagged, 1)
})
test('Yuque 读取分页，表格和置顶小记去重，一次变更仅更新对应文档', async () => {
  let count = 0,
    version = '1'
  const h = {
    get: async (url, params = {}) => {
      let data
      if (url === '/user') data = { id: 8, login: 'personal' }
      else if (url === '/users/personal/repos') data = [{ id: 9, name: '文档', slug: 'docs' }]
      else if (url === '/repos/9/toc')
        data = [
          { title: '测试目录', level: 0 },
          { level: 1, doc_id: 1, title: '正文' },
        ]
      else if (url === '/repos/9/docs')
        data = Array.from({ length: params.offset ? 1 : 100 }, (_, i) => ({
          id: i + params.offset,
          title: '正文' + (i + params.offset),
          updated_at: '2026-12-01',
          latest_version_id: i === 2 ? version : 1,
        }))
      else if (url.startsWith('/repos/9/docs/')) {
        count++
        if (url.endsWith('/0'))
          data = { body_sheet: JSON.stringify({ data: [{ table: [['一行', '二行']] }] }), type: 'Sheet' }
        else if (url.endsWith('/1'))
          data = {
            body_table: {
              records: [{ values: [{ value: '行' + (params.page || 1) }] }],
              totalCount: 2,
              page: params.page || 1,
              pageSize: 1,
            },
          }
        else data = { body: 'Hello **world** ' + version }
      } else if (url === '/notes')
        data = { pin_notes: [{ id: 101 }], notes: [{ id: 101, updated_at: '2026-12-01' }], has_more: false }
      else if (url === '/notes/101') data = { content: { source: '小记正文' } }
      else throw Error(url)
      return { data }
    },
  }
  const start = () => work.start('api', (j) => synchronize(s, { userId: 8, notes: true }, j, h)).done
  await start()
  assert.equal(s.history()[0].failed, 0, JSON.stringify(s.history()))
  assert.equal(s.history()[0].added, 102)
  assert.equal(s.stats().short, 1)
  assert.equal(s.list({ q: '行2' }).total, 1)
  assert.equal(s.list({ q: '一行' }).total, 1)
  version = '2'
  count = 0
  await start()
  assert.equal(count, 1)
  assert.equal(s.history()[0].updated, 2)
  assert.equal(s.db.prepare("SELECT count(*) n FROM docs WHERE instr(plain,'Hello world 2')>0").get().n, 1)
  assert.equal(typeof api('placeholder').get, 'function')
})
test('本地授权保存、断开和重新读取', async () => {
  await s.credentials({ userId: 777, token: 'mock-only' })
  assert.ok(!s.get('yuque').includes('mock-only'))
  assert.equal((await s.credentials()).userId, 777)
  await s.credentials(null)
  assert.equal(await s.credentials(), null)
  s.db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
