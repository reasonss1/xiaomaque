import { transact } from './drag.js'
import { menu, copyText, notice } from './popups.js'
import { reorder } from './markdown.js'

export const types = [
  ['h0', '正文', 'pilcrow'],
  ['headings', '标题', 'heading'],
  ['bullets', '无序列表', 'list'],
  ['numbers', '有序列表', 'list-ordered'],
  ['task', '任务列表', 'circle-check'],
  ['quote', '引用', 'quote'],
  ['block', '代码块', 'square-code'],
]
export const tableExample =
  '| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |'
export function template(type) {
  if (type === 'table') return tableExample
  if (type === 'rule') return '---'
  if (type === 'h0') return ''
  return convert('Paragraph', type === 'block' ? '代码' : type.startsWith('h') ? '标题' : '内容', type)
}

export function convert(current, source, target) {
  let lines = source.split('\n')
  if (current.startsWith('SetextHeading')) lines.pop()
  if (current.startsWith('ATXHeading'))
    lines[0] = lines[0].replace(/^ {0,3}#{1,6}(?:[ \t]+|$)/, '').replace(/[ \t]+#+[ \t]*$/, '')
  if (current === 'Blockquote') lines = lines.map((line) => line.replace(/^ {0,3}>[ \t]?/, ''))
  if (current === 'BulletList' || current === 'OrderedList')
    lines = lines.map((line) => line.replace(/^ {0,3}(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, ''))
  if (target === 'block') {
    const fence = '`'.repeat(Math.max(3, ...(source.match(/`+/g) || []).map((m) => m.length + 1)))
    return fence + '\n' + source + '\n' + fence
  }
  let i = 0
  return lines
    .map((line) => {
      if (!line.trim()) return line
      const prefix =
        target === 'quote'
          ? '> '
          : target === 'task'
            ? '- [ ] '
            : target === 'bullets'
              ? '- '
              : target === 'numbers'
                ? ++i + '. '
                : target === 'h0'
                  ? ''
                  : '#'.repeat(Number(target[1])) + ' '
      return prefix + line
    })
    .join('\n')
}

export function indent(text, more) {
  const lines = text.split('\n')
  // Four spaces can silently turn a normal paragraph into a code block.
  if (more && lines.some((l) => /^ {2,}\S/.test(l))) return text
  return lines.map((l) => (!l.trim() ? l : more ? '  ' + l : l.replace(/^(?: {1,2}|\t)/, ''))).join('\n')
}

export function insertBelow(view, at, type, text = template(type)) {
  const doc = view.state.doc
  const end = at < doc.length && doc.lineAt(at + 1).text ? '\n' : ''
  const start = at + 2
  const label =
    type === 'h0' || type === 'duplicate' || type === 'table' || type === 'rule'
      ? ''
      : type === 'block'
        ? '代码'
        : type.startsWith('h')
          ? '标题'
          : '内容'
  const pos =
    start + (label ? text.lastIndexOf(label) : type === 'duplicate' || type === 'h0' ? text.length : 0)
  transact(view, {
    changes: { from: at, insert: '\n\n' + text + end },
    selection: { anchor: pos, head: pos + label.length },
    scrollIntoView: true,
  })
}

export function openBlockMenu(view, grip, { items, index }) {
  const block = items[index]
  const { doc } = view.state
  const { from, to, type } = block
  const text = doc.sliceString(from, to)
  const line = grip.parentElement
  const lines = [line]
  let next = line
  if (line.classList.contains('cm-line')) {
    for (let i = doc.lineAt(from).number; i < doc.lineAt(to).number; i++) {
      next = next.nextElementSibling
      if (!next?.classList.contains('cm-line')) break
      lines.push(next)
    }
  }
  const replace = (insert) => {
    if (insert === text) return
    transact(view, {
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true,
    })
  }
  const remove = () => {
    // Leave a paragraph boundary if this block separated adjacent paragraphs.
    const end = to === doc.length ? to : to + 1
    const start = from > 0 && (end === doc.length || doc.lineAt(from - 1).text === '') ? from - 1 : from
    const insert = start === from && from > 0 && end < doc.length && doc.lineAt(end).text ? '\n' : ''
    transact(view, {
      changes: { from: start, to: end, insert },
      selection: { anchor: start },
      scrollIntoView: true,
    })
  }
  const copy = async (cut) => {
    if (!(await copyText(view, text))) return
    if (cut) {
      if (view.state.doc !== doc || !grip.isConnected || view.state.readOnly)
        return notice(view, '笔记已变化，仅复制了内容')
      remove()
    }
    notice(view, cut ? '已剪切，可撤销' : '已复制')
  }
  const move = (step) => transact(view, reorder(doc, items, index, step < 0 ? index - 1 : index + 2))
  const image = /^!\[[^\n]*?\]\([^\n]+\)$/.test(text)
  const link = /^\[[^\n]*?\]\([^\n]+\)$/.test(text)
  const editable =
    !image && /^(Paragraph|Blockquote|BulletList|OrderedList|(?:ATX|Setext)Heading\d)$/.test(type)
  function options(rows, choose) {
    return rows.map(([id, name, icon]) => {
      if (id === 'headings')
        return [
          id,
          name,
          icon,
          Array.from({ length: 6 }, (_, i) => {
            const code = 'h' + (i + 1)
            return [code, '标题 ' + (i + 1), icon, () => choose(code)]
          }),
        ]
      return [id, name, icon, () => choose(id)]
    })
  }
  const convertTypes = editable ? options(types, (id) => replace(convert(type, text, id))) : []
  if (image || link)
    convertTypes.unshift([
      'media',
      image ? '转为链接' : '转为图片',
      image ? 'link-2' : 'image',
      () => replace(image ? text.slice(1) : '!' + text),
    ])
  const add = [...types, ['table', '表格', 'table'], ['rule', '分割线', 'columns-2']]
  const settings = line.querySelector('[data-grid="settings"]')
  const edit = line.querySelector('[data-block-edit]')
  menu(
    view,
    grip,
    [
      !!settings && ['table', '表格设置', 'table', settings.menuItems()],
      !!edit && ['edit', edit.textContent, 'pencil', () => edit.click()],
      convertTypes.length > 0 && ['convert', '转化为', 'refresh-cw', convertTypes],
      ['below', '在下方添加', 'plus', options(add, (id) => insertBelow(view, to, id))],
      null,
      ['copy', '复制', 'copy', () => copy(false)],
      ['cut', '剪切', 'file-text', () => copy(true)],
      ['duplicate', '创建副本', 'files', () => insertBelow(view, to, 'duplicate', text)],
      editable && [
        'indent',
        '缩进',
        'align-left',
        [
          ['more', '增加缩进', 'arrow-right', () => replace(indent(text, true))],
          ['less', '减少缩进', 'arrow-left', () => replace(indent(text, false))],
        ],
      ],
      (items[index - 1]?.movable || items[index + 1]?.movable) && [
        'move',
        '移动',
        'move',
        [
          items[index - 1]?.movable && ['up', '上移', 'move', () => move(-1), 'Alt ↑'],
          items[index + 1]?.movable && ['down', '下移', 'move', () => move(1), 'Alt ↓'],
        ],
      ],
      null,
      ['delete', '删除', 'trash', remove],
    ],
    lines
  )
}
