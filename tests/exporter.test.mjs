import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createExports } from './fixtures.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { store } from '../store.mjs'
import { uploadFiles } from '../import-files.mjs'
import { jobs } from '../sync.mjs'
test('Yuque Exporter v1.0.7 多库、精简元数据、带空格的图片、去重和移动', async (t) => {
  const tmp = fs.mkdtempSync(join(tmpdir(), 'xiaomaque-export-'))
  const s = store(tmp, 'testing'),
    work = jobs(s)
  t.after(() => {
    s.db.close()
    fs.rmSync(tmp, { recursive: true })
  })
  await createExports(tmp)
  const run = async (n) => {
    await work.start('ZIP', (j) =>
      uploadFiles(s, [{ name: n ? 'yuque_export.zip' : 'file.zip', path: join(tmp, n + '.zip') }], {}, j)
    ).done
    const stats = s.history()[0]
    assert.equal(stats.failed + stats.attention + stats.issues.length, 0, JSON.stringify(stats))
    return stats
  }
  assert.equal((await run(0)).added, 3)
  assert.equal(s.stats().books.length, 2)
  const first = s.db.prepare("select * from docs where title='参考 #1'").get()
  assert.equal(first.book, '甲库')
  assert.equal(first.folder, '目录')
  assert.equal(first.modified, '2025-11-30T02:45:56.000Z')
  assert(!first.source.includes('doc_id'))
  assert.match(first.body, /img src="\/library\/api\/media\//)
  const ext = decodeURIComponent(first.body.match(/#external=([^"]+)/)[1])
  assert.equal(s.db.prepare('select book from docs where external=?').get(ext).book, '甲库')
  s.db.prepare("update docs set memo='测试',flag=1 where id=?").run(first.id)
  // URL-encoding changes the Markdown source, but the same image must still resolve.
  assert.equal((await run(1)).updated, 1)
  assert.equal(s.db.prepare('select body from docs where id=?').get(first.id).body, first.body)
  assert.equal((await run(1)).skipped, 3)
  assert.equal((await run(2)).updated, 1)
  const moved = s.db.prepare('select * from docs where id=?').get(first.id)
  assert.equal(moved.memo, '测试')
  assert.equal(moved.folder, '新目录')
  assert.equal(moved.title, '测试 (2)')
  assert.equal(s.stats().total, 3)
})
