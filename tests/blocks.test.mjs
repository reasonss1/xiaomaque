import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Text } from '@codemirror/state'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { blocks, splitCells, escapeCell, tableRows, reorder } from '../editor/markdown.js'
import { parseLayout, layoutComment } from '../static/table-layout.js'
import { render } from '../content.mjs'

function read(source) {
  const doc = Text.of(source.split('\n'))
  return { doc, items: blocks(doc, markdownLanguage.parser.parse(source)) }
}
const meta = '<!--xmq-grid:180,230;0,76-->'
const grid = '| 一 | 二 |\n|:--|--:|\n| 甲\\|乙 | 丙 |'

test('表格尺寸仅应用于紧邻的表格，忽略不合法和超出范围的标记', async () => {
  assert.deepEqual(parseLayout(layoutComment(meta)), { widths: [180, 230], heights: [0, 76] })
  for (const code of [
    '0,0',
    '012,-2;0',
    '64,70;601',
    '1201;33',
    '1;2',
    '88;55:66',
    '100;0"',
    '0,'.repeat(129) + '0;0',
  ])
    assert.equal(parseLayout(code), null)
  for (const exporter of [true, false]) {
    const html = async (body) =>
      (await render(null, { body, format: 'markdown' }, { exporter, localOnly: true })).body
    assert.match(await html(meta + '\n' + grid), /<table data-xmq-grid="180,230;0,76">/)
    assert.doesNotMatch(await html(meta + '\n\n' + grid), /xmq-grid/)
    assert.doesNotMatch(await html('<!--xmq-grid:9999;0-->\n' + grid), /xmq-grid/)
  }
})
test('保留表格转义、空单元格与对齐行，列数不一致时保留源码', () => {
  assert.deepEqual(
    splitCells(' 甲\\|乙 |  丙 ').map((c) => c.text),
    ['甲\\|乙', '丙']
  )
  assert.deepEqual(
    splitCells('||a||').map((c) => c.text),
    ['', 'a', '']
  )
  assert.equal(escapeCell('A|B\\|C'), 'A\\|B\\|C')
  const { items, doc } = read(meta + '\n' + grid)
  assert.equal(items.length, 1)
  const cell = tableRows(doc, items[0])[1][0]
  assert.equal(doc.sliceString(cell.from, cell.to), '甲\\|乙')
  const bad = read(grid + '\n| 1 | 2 | 3 |')
  assert.equal(tableRows(bad.doc, bad.items[0]), null)
})
test('拖动表格时携带尺寸，代码块、配图和列表作为完整区块移动', () => {
  const pic = '![示意](assets/a.png)',
    code = '```md\n' + grid + '\n```',
    table = meta + '\n' + grid
  const parts = ['## 标题', table, code, pic, '- 甲\n- 乙']
  const { items, doc } = read(parts.join('\n\n'))
  assert.equal(items.length, 5)
  const { changes } = reorder(doc, items, 1, 4)
  assert.equal(changes.insert, [code, pic, table].join('\n\n'))
  assert.equal(reorder(doc, items, 3, 1).changes.insert, [pic, table, code].join('\n\n'))
  assert.equal(reorder(doc, items, 2, 3), null)
})
test('拖动保留文档头，不跨越 HTML 区块或未闭合的围栏', () => {
  const { items, doc } = read(
    '---\ntitle: abc\n---\n\n第一段\n\n<div>\n\n第二段\n\n</div>\n\n末段\n\n```\n未闭合'
  )
  assert.equal(doc.sliceString(items[0].from, items[0].to), '第一段')
  assert.equal(reorder(doc, items, 0, 3), null)
  assert.equal(reorder(doc, items, items.length - 1, items.length - 2), null)
})
