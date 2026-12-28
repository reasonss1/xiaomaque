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

export async function writingFiles(dir) {
  for (let i = 1; i <= 2; i++) {
    const zip = new JSZip()
    const book = 'yuque_export/验证库/'
    const add = (id, title, body) => {
      const meta = { doc_id: id, book_id: 5, title, updated_at: '2025-06-0' + i + 'T10:01:00Z' }
      const header = Object.entries(meta)
        .map(([key, value]) => key + ': ' + JSON.stringify(value))
        .join('\n')
      zip.file(book + '分区/' + title + '.md', '---\n' + header + '\n---\n\n' + body)
    }
    const markdown =
      '# 记录\n\n' +
      (i === 1 ? '普通段落' : '再导入的文字') +
      '\n\n## 重复小节\n\n示例文本\n\n' +
      '![测试](<./素材 文件.assets/示 例.png?width=20>)\n\n[附件](../附录/示例.patch)\n\n' +
      '行内 **强调** 和正文。\n\n'.repeat(32) +
      '## 重复小节\n\n分项\n\n- 一\n- 二\n\n### 三级\n\n' +
      '#### 四级\n\n##### 五级\n\n###### 六级\n\n[外部链接](https://example.invalid/)\n\n' +
      '示例代码段\n\n'.repeat(37) +
      '\n\n尾部\x00保留\n'
    add(3, '记录', markdown)
    writeFileSync(join(dir, 'expected' + i + '.md'), markdown)
    zip.file(book + '分区/素材 文件.assets/示 例.png', pixel)
    zip.file(book + '附录/示例.patch', 'example-patch')
    if (i === 1) {
      add(4, '没有小节', '段落导航\n\n- 列表一\n- 列表二')
      add(5, '其他记录', '此篇不该出现在打印页。\n\n## 标题\n\n[单独附件](./附件.zipx)')
      zip.file(book + '分区/附件.zipx', 'other')
    }
    writeFileSync(join(dir, 'test-' + i + '.zip'), await zip.generateAsync({ type: 'nodebuffer' }))
  }
}

export async function outlineFiles(dir) {
  const nodes = []
  for (let part = 1; part <= 20; part++) {
    const zip = new JSZip()
    const add = (doc_id, title, relative, book_id = 1, parent_id = null, order = 0) => {
      const path = 'yuque_export/示例库' + book_id + '/' + relative + '.md'
      const header = '---\ntitle: ' + JSON.stringify(title) + '\ndoc_id: ' + doc_id + '\n---\n\n'
      zip.file(
        path,
        header +
          ('模拟正文 ' + doc_id + '\n\n').repeat(75) +
          (doc_id === 1 ? '[下载补丁](./example.assets/example.patch)' : '')
      )
      nodes.push({ book_id, node_id: 'd' + doc_id, parent_id, doc_id, type: 'DOC', order, title })
    }
    if (part === 1) {
      zip.file('yuque_export/示例库1/example.assets/example.patch', 'mock patch')
      add(1, '第一章', '第一章', 1, null, 10)
      add(2, '第二节', '第一章/第二节', 1, 'd1')
      add(3, '最后一层', '第一章/第二节/三级/四级/五级/最后一层', 1, 'f3')
      add(4, '重名', '重名1', 1, null, 1)
      add(5, '重名', '重名2', 1, null, 4)
      add(6, '分支测试', '重名/分支测试', 1, 'd5')
      add(7, '第一章', '第一章', 2)
      add(8, '仅在另一个库', '第一章/仅在另一个库', 2, 'd7')
      for (let i = 9; i < 400; i++) add(i, '文档 ' + i, '其他/' + i, 1, 'f4', 400 - i)
      const parents = ['d2', 'f1', 'f2', null]
      const labels = ['目录 / 三级', '四级', '五级', '其他']
      for (let i = 0; i < 4; i++)
        nodes.push({
          book_id: 1,
          node_id: 'f' + (i + 1),
          parent_id: parents[i],
          doc_id: null,
          type: 'TITLE',
          order: 15,
          title: labels[i],
        })
    } else add(500 + part, '扩展 ' + part, '新目录/' + part, 3, null, part)
    writeFileSync(
      join(dir, 'batch-' + String(part).padStart(2, '0') + '.zip'),
      await zip.generateAsync({ type: 'nodebuffer' })
    )
  }
  writeFileSync(
    join(dir, 'Yuque-Tree.json'),
    JSON.stringify({ format: 'yuque-tree-v1', nodes: nodes.reverse() })
  )
}
