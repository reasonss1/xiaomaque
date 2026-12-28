import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { buffer } from 'node:stream/consumers'
import JSZip from 'jszip'
import tar from 'tar-stream'

// Synthetic fixtures only. Never use personal exports for automated tests.
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
)

export async function createFiles(dir) {
  const archive = new JSZip()
  archive.file(
    '观察/观鸟记录.md',
    '# 观鸟记录\n\n在河边遇见一只小麻雀\n\n![示意图](../图像/图片.png)\n\n[继续](../索引.md)'
  )
  archive.file('索引.md', '自然观察手册')
  archive.file('图像/图片.png', pixel)
  writeFileSync(join(dir, '自然手记.zip'), await archive.generateAsync({ type: 'nodebuffer' }))

  const pack = tar.pack()
  const result = buffer(pack)
  const tocYml =
    '- type: TITLE\n  title: 实验\n  level: 0\n- type: DOC\n  title: 图表\n  url: abc\n  level: 1'
  pack.entry(
    { name: 'book/$meta.json' },
    JSON.stringify({ meta: JSON.stringify({ book: { name: '实验手册', id: 712, tocYml } }) })
  )
  pack.entry(
    { name: 'book/abc.json' },
    JSON.stringify({
      doc: {
        title: '图表',
        body: '<p>采集方式</p><table><tr><td>样本一</td><td>数据二</td></tr></table>',
        id: 287,
      },
    })
  )
  pack.finalize()
  writeFileSync(join(dir, '实验手册.lakebook'), gzipSync(await result))
  writeFileSync(join(dir, '测试.txt'), '普通导入')
}

export async function createExports(dir) {
  for (let i = 0; i < 3; i++) {
    const zip = new JSZip()
    const root = i === 0 ? 'yuque_export/' : ''
    const book = root + '甲库/'
    const section = i < 2 ? '目录/' : '新目录/'
    const name = i < 2 ? '参考 #1' : '测试 (2)'
    const head = {
      title: name,
      url: 'ref',
      doc_id: 12467,
      book_id: 1,
      created_at: '',
      updated_at: '2025-11-30T02:45:56Z',
      exported_at: '2026-11-0' + (i + 1) + 'T04:12:41.223',
    }
    const md =
      '---\r\n' +
      Object.entries(head)
        .map(([k, v]) => k + ': ' + JSON.stringify(v))
        .join('\r\n') +
      '\r\n---\r\n\r\n'
    const asset = name + '.assets/图 片-012abc4567.png'
    const imagePath = i === 1 ? asset.split('/').map(encodeURIComponent).join('/') : asset
    zip.file(book + section + name + '.md', md + '![图片](./' + imagePath + ')\r\n\r\n[其他](../其他.md)')
    zip.file(book + section + asset, pixel)
    zip.file(book + '其他.md', '---\ndoc_id: "12468"\n---\n\n模拟材料')
    zip.file(root + '乙库/其他.md', '---\ndoc_id: 12469\n---\n\n模拟乙库')
    zip.file(root + '.yuque_export_state/1.json', '{}')
    writeFileSync(join(dir, i + '.zip'), await zip.generateAsync({ type: 'nodebuffer' }))
  }
}
