import { syntaxTree } from '@codemirror/language'
import { transact } from './drag.js'
import { indent, insertBelow } from './block-menu.js'
import { button, dialog, closePopup, notice } from './popups.js'

const inline = {
  italic: ['*', '*', '斜体文字'],
  strike: ['~~', '~~', '删除线'],
  underline: ['<u>', '</u>', '下划线'],
  mark: ['<mark>', '</mark>', '高亮文字'],
  sup: ['<sup>', '</sup>', '上标'],
  sub: ['<sub>', '</sub>', '下标'],
}
const callouts = {
  info: 'ℹ️ 信息',
  success: '✅ 成功',
  warning: '⚠️ 警告',
  danger: '⛔ 危险',
  tips: '💡 提示',
}
const mac = /Mac|iPad|iPhone/.test(navigator.platform)
function keys(code) {
  return code
    .split('+')
    .map((part) => (part === 'Ctrl' && mac ? 'Command' : part === 'Alt' && mac ? 'Option' : part))
}

function around(view, command) {
  const { state } = view
  const { from, to } = state.selection.main
  const [left, right, hint] = inline[command]
  const text = state.sliceDoc(from, to) || hint
  const unwrap =
    from >= left.length &&
    state.sliceDoc(from - left.length, from) === left &&
    state.sliceDoc(to, to + right.length) === right
  const start = unwrap ? from - left.length : from + left.length
  transact(view, {
    changes: unwrap
      ? { from: start, to: to + right.length, insert: text }
      : { from, to, insert: left + text + right },
    selection: { anchor: start, head: start + text.length },
  })
}

function lines(view, id) {
  const { state } = view
  const { doc } = state
  const { from, to } = state.selection.main
  const first = doc.lineAt(from).from,
    last = doc.lineAt(to > from ? to - 1 : to).to
  const text = state.sliceDoc(first, last)
  let insert
  if (id === 'clear') {
    if (from !== to) {
      const selected = state.sliceDoc(from, to)
      for (const [a, b] of [['**', '**'], ['`', '`'], ...Object.values(inline)]) {
        if (
          from >= a.length &&
          state.sliceDoc(from - a.length, from) === a &&
          state.sliceDoc(to, to + b.length) === b
        )
          return transact(view, {
            changes: { from: from - a.length, to: to + b.length, insert: selected },
            selection: { anchor: from - a.length, head: to - a.length },
          })
      }
    }
    // Remove parsed formatting only. Leave links, code contents and comments intact.
    const changes = [],
      tags = []
    const start = from === to ? first : from,
      end = from === to ? last : to
    syntaxTree(state).iterate({
      from: first,
      to: last,
      enter(n) {
        if (['Table', 'FencedCode', 'CodeBlock', 'Link', 'Image', 'CommentBlock'].includes(n.name))
          return false
        if (n.from < start || n.to > end || n.from === n.to) return
        if (from !== to && n.name.endsWith('Mark') && (n.node.parent.from < start || n.node.parent.to > end))
          return
        if (
          ['EmphasisMark', 'StrikethroughMark'].includes(n.name) ||
          (n.name === 'CodeMark' && n.node.parent.name === 'InlineCode')
        )
          changes.push({ from: n.from, to: n.to })
        if (n.name === 'HeaderMark' && n.node.parent.name.startsWith('ATX'))
          changes.push({ from: n.from, to: n.to + Number(state.sliceDoc(n.to, n.to + 1) === ' ') })
        if (n.name === 'HTMLTag') {
          const tag = /^<(\/?)(u|mark|sup|sub)>$/.exec(state.sliceDoc(n.from, n.to))
          if (!tag) return
          const range = { from: n.from, to: n.to }
          if (!tag[1]) tags.push([tag[2], range])
          else if (tags.at(-1)?.[0] === tag[2]) changes.push(tags.pop()[1], range)
        }
      },
    })
    if (changes.length) transact(view, { changes: changes.sort((a, b) => a.from - b.from) })
    return
  }
  if (id === 'task') {
    const checked = text.split('\n').every((l) => /^[-*+] \[[ xX]\] /.test(l))
    insert = text
      .split('\n')
      .map((l) => (checked ? '' : '- [ ] ') + l.replace(/^(?:[-*+]|\d+\.) (?:\[[ xX]\] )?/, ''))
      .join('\n')
  } else insert = indent(text, id === 'indent')
  if (insert === text) return notice(view, '已到缩进边界')
  transact(view, { changes: { from: first, to: last, insert }, selection: { anchor: first + insert.length } })
}

export function shortcuts(view, { format, extra = [], insert, save, live }) {
  const groups = [
    [
      '格式',
      [
        ...Array.from({ length: 7 }, (_, i) => [
          'h' + i,
          i ? '标题 ' + i : '正文',
          'Ctrl+Alt+' + i,
          i ? '#'.repeat(i) + ' 空格' : '',
        ]),
        ['bold', '加粗', 'Ctrl+B', '**文字**'],
        ['italic', '斜体', 'Ctrl+I', '*文字*'],
        ['underline', '下划线', 'Ctrl+U'],
        ['strike', '删除线', 'Ctrl+Shift+X', '~~文字~~'],
        ['sup', '上标', 'Ctrl+Shift+.'],
        ['sub', '下标', 'Ctrl+Shift+,'],
        ['clear', '清除格式', 'Ctrl+\\'],
        ['indent', '增加缩进', 'Ctrl+]'],
        ['outdent', '减少缩进', 'Ctrl+['],
        ...extra,
      ],
    ],
    [
      '插入',
      [
        ['insert', '插入内容', 'Ctrl+/', insert ? '/' : ''],
        ['numbers', '有序列表', 'Ctrl+Shift+7', '1. 空格'],
        ['bullets', '无序列表', 'Ctrl+Shift+8', '- 空格'],
        ['task', '任务列表', 'Ctrl+Alt+T', '- [ ] 空格'],
        ['quote', '引用', 'Ctrl+Shift+U', '> 空格'],
        ['link', '链接', 'Ctrl+K', '[文字](网址)'],
        ['code', '行内代码', 'Ctrl+E', '`文字`'],
        ['block', '代码块', 'Ctrl+Alt+K', '``` 回车'],
        ['rule', '分割线', 'Ctrl+Alt+S', '--- 回车'],
        ['table', '插入表格', 'Ctrl+Alt+G', '|甲|乙| 回车'],
        ...Object.entries(callouts).map(([id, label]) => [
          id,
          id === 'tips' ? '提示框' : label.slice(label.indexOf(' ') + 1) + '提示框',
          '',
          ':::' + id + ' 回车',
        ]),
      ],
    ],
    [
      '内容块与表格',
      [
        ['actions', '内容块菜单', 'Alt+Enter', '点击六点手柄'],
        ['move', '移动内容块', 'Alt+↑ / ↓', '聚焦六点手柄'],
        ['cell', '切换单元格', 'Tab', 'Shift + Tab 返回'],
        ['cellEnd', '完成单元格', 'Enter', 'Esc 取消'],
      ],
    ],
    [
      '编辑',
      [
        ['undo', '撤销', 'Ctrl+Z'],
        ['redo', '重做', 'Ctrl+Shift+Z'],
        ['save', '保存', 'Ctrl+S'],
        ['paste', '粘贴', 'Ctrl+V'],
        ['plain', '粘贴纯文本', 'Ctrl+Shift+V'],
        ['help', '快捷键面板', 'Ctrl+Alt+?'],
      ],
    ],
  ]
  if (!extra.some((r) => r[0] === 'mark')) groups[0][1].push(['mark', '高亮', 'Ctrl+Alt+H'])
  const rows = groups.flatMap(([, list]) => list)
  const notes = ['move', 'cell', 'cellEnd', 'paste', 'plain']
  const commands = new Map(
    rows.filter(([id, , key]) => key && !notes.includes(id)).map((row) => [row[2], row])
  )
  const host = view.dom.closest('#composer')
  for (const [id, , key] of rows) {
    const el = host?.querySelector('[data-command="' + id + '"]')
    if (el && key) el.title = el.getAttribute('aria-label') + ' · ' + keys(key).join(' + ')
  }
  function execute([id, , , hint, custom]) {
    if (view.state.readOnly || !live()) return
    if (custom) return custom()
    if (id === 'help') return show()
    if (id === 'insert') return insert ? insert() : show(true)
    if (id === 'save') return save?.()
    if (id === 'actions') {
      const pos = view.state.selection.main.head
      const { node } = view.domAtPos(pos)
      const row = (node.nodeType === 1 ? node : node.parentElement)?.closest('.cm-line')
      let line = row
      while (line && !line.querySelector('.block-grip') && line.textContent)
        line = line.previousElementSibling
      const grip = line?.querySelector('.block-grip')
      if (grip) grip.click()
      else notice(view, '请选择一个有六点手柄的内容块')
      return
    }
    if (id === 'rule' || Object.hasOwn(callouts, id)) {
      const { head } = view.state.selection.main
      const line = view.state.doc.lineAt(head)
      const text = id === 'rule' ? '---\n' : '> ' + callouts[id] + '　'
      if (line.length) insertBelow(view, line.to, 'h0', text)
      else
        transact(view, { changes: { from: head, insert: text }, selection: { anchor: head + text.length } })
      return
    }
    if (['clear', 'indent', 'outdent', 'task'].includes(id)) return lines(view, id)
    if (Object.hasOwn(inline, id)) return around(view, id)
    format(id)
  }
  function show(inserting = false) {
    const d = dialog(view, inserting ? '插入内容' : '快捷键', 'shortcut-panel')
    const input = document.createElement('input')
    input.type = 'search'
    input.placeholder = '搜索功能、快捷键或 Markdown'
    input.setAttribute('aria-label', '搜索快捷键')
    input.autocomplete = 'off'
    const list = document.createElement('div')
    list.className = 'key-list'
    function draw() {
      const term = input.value.toLowerCase().replace(/[\s+]/g, '')
      list.replaceChildren()
      for (const [name, entries] of groups) {
        if (inserting && name !== '插入') continue
        const filtered = entries.filter(
          ([id, label, key, md]) =>
            !(inserting && id === 'insert') &&
            [name, label, id, key, keys(key).join(''), md]
              .join(' ')
              .toLowerCase()
              .replace(/[\s+]/g, '')
              .includes(term)
        )
        if (!filtered.length) continue
        const head = document.createElement('div')
        head.className = 'key-row key-heading'
        for (const text of [name, '快捷键', 'Markdown']) {
          const h = document.createElement('span')
          h.textContent = text
          head.append(h)
        }
        list.append(head)
        for (const row of filtered) {
          const [id, label, key, md] = row
          const enabled = !notes.includes(id) && id !== 'help'
          const b = enabled
            ? button('', null, () => {
                closePopup(view)
                view.focus()
                execute(row)
              })
            : document.createElement('div')
          b.className = 'key-row'
          b.dataset.shortcut = id
          const title = document.createElement('span')
          title.textContent = label
          const codes = document.createElement('span')
          for (const k of key ? keys(key) : []) {
            const tag = document.createElement('kbd')
            tag.textContent = k
            codes.append(tag)
          }
          const hint = document.createElement('small')
          hint.textContent = md || ''
          b.append(title, codes, hint)
          list.append(b)
        }
      }
      if (!list.childElementCount) list.textContent = '没有匹配的快捷键'
      list.scrollTop = 0
    }
    input.oninput = draw
    input.onkeydown = (e) => {
      if (e.isComposing) return
      if (e.key === 'Enter') {
        e.preventDefault()
        list.querySelector('button')?.click()
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        list.querySelector('button')?.focus()
      }
    }
    list.onkeydown = (e) => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.preventDefault()
      const buttons = [...list.querySelectorAll('button')]
      const i = buttons.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)
      ;(buttons[i] || input).focus()
    }
    d.append(input, list)
    draw()
    d.showModal()
    input.focus()
  }
  function keydown(e) {
    if (
      !live() ||
      view.state.readOnly ||
      e.defaultPrevented ||
      e.isComposing ||
      e.getModifierState('AltGraph') ||
      e.target.closest('input,button,select,textarea')
    )
      return
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Enter') expandLine(e)
      return
    }
    const name =
      { Slash: '/', BracketLeft: '[', BracketRight: ']', Period: '.', Comma: ',', Backslash: '\\' }[e.code] ||
      e.code.replace(/^(Key|Digit)/, '')
    const prefix =
      (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '')
    const row = commands.get(
      name === '/' && e.altKey && (e.ctrlKey || e.metaKey) ? 'Ctrl+Alt+?' : prefix + name
    )
    if (!row) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) execute(row)
  }
  function expandLine(e) {
    const { state } = view
    const { head, empty } = state.selection.main
    const line = state.doc.lineAt(head)
    if (!empty || e.shiftKey || head !== line.to || line.length > 500) return
    const token = line.text
    if (!/^(?::::\w+|```[\w+-]*|\|.*\|)$/.test(token)) return
    for (let node = syntaxTree(state).resolveInner(head, -1); node; node = node.parent)
      if (
        node.name === 'Table' ||
        node.name === 'CodeBlock' ||
        (node.name === 'FencedCode' && node.from !== line.from)
      )
        return
    let text, offset
    if (token.startsWith(':::') && Object.hasOwn(callouts, token.slice(3)))
      text = '> ' + callouts[token.slice(3)] + '　'
    if (token.startsWith('```')) {
      text = token + '\n\n```\n'
      offset = token.length + 1
    }
    if (token.startsWith('|') && !token.includes('\\')) {
      const count = token.split('|').length - 2
      if (count >= 2 && count <= 32)
        text = token + '\n|' + ' --- |'.repeat(count) + '\n|' + '   |'.repeat(count) + '\n'
    }
    if (!text) return
    e.preventDefault()
    e.stopPropagation()
    transact(view, {
      changes: { from: line.from, to: line.to, insert: text },
      selection: { anchor: line.from + (offset ?? text.length) },
    })
  }
  view.dom.addEventListener('keydown', keydown, true)
  return {
    show: () => show(),
    close: () => closePopup(view),
    destroy() {
      closePopup(view)
      view.dom.removeEventListener('keydown', keydown, true)
    },
  }
}
