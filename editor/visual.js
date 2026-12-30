import { syntaxTree } from '@codemirror/language'
import { EditorState, findClusterBreak, Prec } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import { transact } from './drag.js'

const styles = {
  StrongEmphasis: 'cm-strong',
  Emphasis: 'cm-emphasis',
  Strikethrough: 'cm-strikethrough',
  InlineCode: 'cm-code',
  Link: 'cm-link',
  Image: 'visual-image',
  Autolink: 'cm-link',
}

function inlineRange(node) {
  const { from, to, name } = node
  const link = name === 'Link' || name === 'Image'
  const open = node.firstChild
  const close = link ? node.getChildren('LinkMark')[1] : node.lastChild
  if (!open || !close || open.to > close.from || (link && close.to === to)) return
  return { from, start: open.to, end: close.from, to }
}

// Table cells already have a parsed subtree. Use text nodes for all content,
// including embedded HTML. Editing a uniformly styled cell keeps its wrapper.
export function renderCell(cell, state, data) {
  const text = (a, b) => state.sliceDoc(a, b).replace(/\\\|/g, '|')
  function append(parent, node, from, to) {
    let pos = from
    for (let n = node.firstChild; n && n.from < to; n = n.nextSibling) {
      if (n.from < pos || n.to > to) continue
      const pair = Object.hasOwn(styles, n.name) && inlineRange(n)
      if (!pair && n.name !== 'Comment') continue
      parent.append(text(pos, n.from))
      if (pair) {
        const span = document.createElement('span')
        span.className = styles[n.name]
        append(span, n, pair.start, pair.end)
        parent.append(span)
      }
      pos = n.to
    }
    parent.append(text(pos, to))
  }
  const node = cellNode(state, data)
  if (node) append(cell, node, data.from, data.to)
  else cell.textContent = text(data.from, data.to)
}

function cellNode(state, data) {
  let node = syntaxTree(state).resolveInner(data.from, 1)
  while (node && node.name !== 'TableCell') node = node.parent
  if (node && node.from === data.from && node.to === data.to) return node
}

export function cellInput(state, data) {
  const node = cellNode(state, data)?.firstChild
  if (
    node &&
    node.from === data.from &&
    node.to === data.to &&
    Object.hasOwn(styles, node.name) &&
    node.name !== 'Image'
  ) {
    const range = inlineRange(node)
    if (range && range.start !== range.end) {
      const { start, end } = range
      return { start, end, css: styles[node.name], text: state.sliceDoc(start, end) }
    }
  }
  return data
}

class Marker extends WidgetType {
  constructor(text, task = false) {
    super()
    this.text = text
    this.task = task
  }
  eq(other) {
    return this.text === other.text && this.task === other.task
  }
  toDOM(view) {
    if (!this.task) {
      const el = document.createElement('span')
      el.className = 'visual-bullet'
      el.textContent = this.text
      return el
    }
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'visual-task'
    box.checked = this.text !== ' '
    box.setAttribute('aria-label', '完成任务')
    box.onchange = () => {
      const from = view.posAtDOM(box) + 1
      if (view.state.readOnly || view.state.sliceDoc(from, from + 1) !== this.text) {
        box.checked = !box.checked
        return
      }
      transact(view, { changes: { from, to: from + 1, insert: box.checked ? 'x' : ' ' } })
    }
    return box
  }
}

// Decorate the parsed source, never the rendered HTML. Keep the same ranges
// when the caret enters a styled word, so that the line doesn't jump.
export function renderText(state, from, to, decos, atomic, covered) {
  const { doc } = state
  function hide(start, end, spec = {}) {
    if (end <= start) return
    const range = Decoration.replace({ ...spec, inclusive: false }).range(start, end)
    decos.push(range)
    atomic.push(range)
  }
  function mark(cls, start, end) {
    if (end > start) decos.push(Decoration.mark({ class: cls }).range(start, end))
  }
  function line(cls, pos) {
    decos.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from))
  }
  function afterSpace(pos) {
    return pos + Number(/[ \t]/.test(doc.sliceString(pos, pos + 1)))
  }
  const tags = []
  syntaxTree(state).iterate({
    from,
    to,
    enter(n) {
      const { name, from: a, to: b } = n
      if (name === 'Document') return
      if (covered.has(doc.lineAt(a).from) || name === 'Table' || name === 'CodeBlock') return false
      if (name === 'CommentBlock' || name === 'Comment') {
        const text = doc.sliceString(a, b)
        // A block can have visible text after the closing delimiter.
        let pos = 0
        while ((pos = text.indexOf('<!--', pos)) >= 0) {
          const end = text.indexOf('-->', pos + 4)
          if (end < 0) break
          hide(a + pos, a + end + 3, { comment: true })
          pos = end + 3
        }
        return false
      }
      if (name === 'HTMLTag') {
        const tag = /^<(\/?)(u|mark|sup|sub)>$/.exec(doc.sliceString(a, b))
        if (!tag) return false
        if (!tag[1]) tags.push({ name: tag[2], from: a, start: b })
        else if (tags.at(-1)?.name === tag[2]) {
          const pair = { ...tags.pop(), end: a, to: b }
          if (pair.start < a && doc.lineAt(pair.start).number === doc.lineAt(a).number) {
            hide(pair.from, pair.start, { pair, opening: true })
            hide(pair.end, pair.to, { pair, opening: false })
            mark('inline-' + pair.name, pair.start, a)
          }
        }
        return false
      }
      if (/^(ATX|Setext)Heading/.test(name)) {
        const level = name.at(-1)
        const [first, last] = n.node.getChildren('HeaderMark')
        if (!first) return
        line('cm-heading-line cm-header-' + level, a)
        if (name.startsWith('Setext')) hide(doc.lineAt(first.from).from - 1, first.to)
        else {
          hide(first.from, afterSpace(first.to), { prefix: true })
          if (last) hide(last.from, last.to)
        }
      } else if (Object.hasOwn(styles, name)) {
        const pair = inlineRange(n.node)
        if (!pair) return
        if (name === 'Image' && pair.start === pair.end) {
          hide(a, b, { widget: new Marker('图片') })
          return false
        }
        if (pair.start === pair.end) return
        hide(a, pair.start, { pair, opening: true })
        hide(pair.end, b, { pair, opening: false })
        mark(styles[name], pair.start, pair.end)
        if (name === 'InlineCode') return false
      } else if (name === 'URL' && n.node.parent.name === 'Paragraph') {
        mark('cm-link', a, b)
      } else if (name === 'QuoteMark') {
        hide(a, afterSpace(b), { prefix: true })
        line('visual-quote', a)
      } else if (name === 'ListMark') {
        const text = doc.sliceString(a, b)
        const task = n.node.nextSibling?.getChild('TaskMarker')
        hide(a, afterSpace(b), {
          prefix: true,
          widget: task ? undefined : new Marker(/^\d/.test(text) ? text : '•'),
        })
      } else if (name === 'TaskMarker') {
        hide(a, b, { widget: new Marker(doc.sliceString(a + 1, a + 2), true), prefix: true })
      } else if (name === 'HorizontalRule') {
        line('visual-rule', a)
        hide(a, b)
      } else if (name === 'FencedCode') {
        const [start, end] = n.node.getChildren('CodeMark')
        if (start && end) {
          hide(start.from, start.to)
          hide(end.from, end.to)
          line('visual-fence visual-start', a)
          line('visual-fence visual-end', b)
        }
        return false
      } else if (name === 'Escape') hide(a, a + 1)
    },
  })
}

// Only unwrap an entire Markdown example copied as a fenced response. Ordinary
// code, text inside code, and all existing documents retain their literal bytes.
function paste(event, view) {
  const data = event.clipboardData
  if (!data || data.files.length || view.state.readOnly) return false
  const markdown = data.getData('text/markdown')
  const text = markdown || data.getData('text/plain')
  const fence = /^(\x60{3,}|~{3,})[ \t]*(?:md|markdown)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n)?$/i.exec(
    text
  )
  const { state } = view
  const { from, to } = state.selection.main
  let literal = false
  for (let n = syntaxTree(state).resolveInner(from, -1); n; n = n.parent)
    if (['FencedCode', 'CodeBlock', 'InlineCode'].includes(n.name) && to <= n.to) literal = true
  let content = text
  if (!literal && state.selection.ranges.length === 1) {
    if (fence && !/^(?:\x60{3,}|~{3,})\s*$/m.test(fence[2])) content = fence[2]
    // Block syntax needs its own line when appending notes after a sentence.
    const heading = /^#{1,6}[ \t]+\S/.test(content)
    const block = /^(?:[-+*>][ \t]|\d+\. |\x60{3,}|~{3,}|\|).*\r?\n/.test(content)
    if (heading || block) {
      if (state.sliceDoc(state.doc.lineAt(from).from, from).trim()) content = '\n\n' + content
      if (state.sliceDoc(to, state.doc.lineAt(to).to).trim() && !content.endsWith('\n')) content += '\n\n'
    }
  }
  if (!markdown && content === text) return false
  view.dispatch({ ...state.replaceSelection(content), userEvent: 'input.paste', scrollIntoView: true })
  return true
}

// Don't let delete/backspace remove just one delimiter, or erase an invisible
// comment. At the outer edge delete a visible grapheme, at the inner edge
// unwrap the text. Use the same atomic ranges as keyboard navigation.
function erase(view, field, forward) {
  const { state } = view
  const { from, to } = state.selection.main
  if (state.readOnly || state.selection.ranges.length > 1) return false
  let change
  state.field(field).atomic.between(from, to, (a, b, deco) => {
    const { comment, pair, opening } = deco.spec
    if (from !== to) {
      if (pair && from === pair.start && to === pair.end) change = { from: pair.from, to: pair.to }
      return
    }
    if (pair && from === (forward ? pair.start : pair.end)) {
      const content = state.sliceDoc(pair.start, pair.end)
      if (findClusterBreak(content, 0) === content.length) change = { from: pair.from, to: pair.to }
    }
    if (forward ? a !== from : b !== from) return
    if (comment) {
      change = { cursor: forward ? b : a }
    } else if (pair) {
      const text = state.sliceDoc(pair.start, pair.end)
      if (forward !== opening) {
        change = {
          from: pair.from,
          to: pair.to,
          insert: text,
          cursor: pair.from + (forward ? text.length : 0),
        }
      } else {
        const at = findClusterBreak(text, forward ? 0 : text.length, forward)
        change = (forward ? at === text.length : at === 0)
          ? { from: pair.from, to: pair.to }
          : { from: forward ? pair.start : pair.start + at, to: forward ? pair.start + at : pair.end }
      }
    }
  })
  if (!change) return false
  const { cursor, ...changes } = change
  view.dispatch({
    changes: changes.from == null ? undefined : changes,
    selection: { anchor: cursor ?? changes.from },
    userEvent: forward ? 'delete.forward' : 'delete.backward',
    scrollIntoView: true,
  })
  return true
}

export function visualEditing(field) {
  return [
    EditorView.domEventHandlers({ paste }),
    // Home and pointer selections belong after a hidden block prefix. Leave
    // range selections alone so Select All still includes the entire document.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.selection || tr.docChanged || tr.reconfigured || !tr.selection.main.empty) return tr
      const { head } = tr.selection.main
      const state = tr.startState
      const row = state.doc.lineAt(head)
      if (head !== row.from || !row.length) return tr
      let anchor = head
      state.field(field).atomic.between(head, row.to, (a, b, mark) => {
        if (a === anchor && mark.spec.prefix) anchor = b
      })
      if (anchor === head) return tr
      if (head && state.selection.main.head === anchor && tr.isUserEvent('select.keyboard')) anchor = head - 1
      return [tr, { selection: { anchor }, sequential: true }]
    }),
    Prec.highest(
      keymap.of([
        { key: 'Backspace', run: (v) => erase(v, field, false) },
        { key: 'Delete', run: (v) => erase(v, field, true) },
      ])
    ),
  ]
}

// Selecting a rendered word excludes its hidden markers. Toggle its existing
// format instead of adding a second pair of markers around the same word.
export function removeStyle(view, command) {
  const type = { bold: 'StrongEmphasis', italic: 'Emphasis', strike: 'Strikethrough', code: 'InlineCode' }[
    command
  ]
  if (!type) return false
  const { state } = view
  const { from, to } = state.selection.main
  for (let n = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.name !== type) continue
    const pair = inlineRange(n)
    if (!pair || from !== pair.start || to !== pair.end) return false
    transact(view, {
      changes: [
        { from: pair.from, to: from },
        { from: to, to: pair.to },
      ],
      selection: { anchor: pair.from, head: pair.from + to - from },
    })
    return true
  }
  return false
}

// A URL placeholder would be hidden by the rendered link. Collect its value
// explicitly in the visual editor, including when updating an existing link.
export function visualLink(view) {
  const { state } = view
  let { from, to } = state.selection.main
  let label = state.sliceDoc(from, to)
  let url = 'https://'
  for (let n = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.name !== 'Link' || to > n.to) continue
    const dest = n.getChild('URL')
    if (!dest) break
    from = dest.from
    to = dest.to
    url = state.sliceDoc(from, to)
    label = null
    break
  }
  if (label === '') {
    label = window.prompt('链接文字')?.trim()
    if (!label) return
    label = label.replace(/[[\]\\]/g, '\\$&')
  }
  const input = window.prompt('链接地址', url)?.trim()
  if (!input || input === 'https://') return
  const link = input.replace(/[\s()<>\\]/g, encodeURIChar)
  transact(view, { changes: { from, to, insert: label == null ? link : '[' + label + '](' + link + ')' } })
}
function encodeURIChar(c) {
  return c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c)
}
