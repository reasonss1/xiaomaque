// Build two revisions of the same fictional notebook. Read only the bundled example.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'

const example = new URL('../docs/example/', import.meta.url)
const note = '第一张清晰的麻雀照片.md'
const picture = '相机.assets/清晨.png'
const text = readFileSync(new URL(note, example), 'utf8')
const image = readFileSync(new URL(picture, example))
const output = mkdtempSync(join(tmpdir(), 'xiaomaque-example-'))

for (const [name, extra] of [
  ['01-首次导入.zip', ''],
  ['02-来源更新.zip', '\n## 一周后\n\n这周拍到了三只麻雀。\n'],
]) {
  const zip = new JSZip()
  const folder = zip.folder('yuque_export/观鸟示例/阳台观鸟')
  folder.file(note, text + extra)
  folder.file(picture, image)
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  writeFileSync(join(output, name), bytes, { flag: 'wx' })
}
console.log(output)
