import { shortcuts } from './shortcuts.js'
import { visualLink, removeStyle } from './visual.js'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxHighlighting } from '@codemirror/language'
import { markdownTheme } from './theme.js'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  undo,
  redo,
  undoDepth,
  redoDepth,
} from '@codemirror/commands'
import { liveBlocks } from './blocks.js'
import { transact } from './drag.js'

function format(view, command, live) {
  if (view.state.readOnly) return
  if (live && command === 'link') return visualLink(view)
  if (live && removeStyle(view, command)) return
  if (command === 'undo' || command === 'redo') {
    const apply = command === 'undo' ? undo : redo
    apply(view)
    view.focus()
    return
  }
  const { doc, selection } = view.state
  const { from, to } = selection.main
  const selected = doc.sliceString(from, to)
  const first = doc.lineAt(from),
    end = doc.lineAt(to)
  function insert(value, offset = value.length, length = 0) {
    transact(view, {
      changes: { from, to, insert: value },
      selection: { anchor: from + offset, head: from + offset + length },
      scrollIntoView: true,
    })
  }
  function block(text) {
    const top = from !== first.from || (first.number > 1 && doc.line(first.number - 1).text) ? '\n\n' : ''
    const bottom = to < end.to ? '\n\n' : '\n'
    insert(top + text + bottom)
  }
  if (command === 'bold' || command === 'code') {
    const m = command === 'bold' ? '**' : selected.includes('`') ? '``' : '`'
    const inner = selected || (command === 'bold' ? '加粗文字' : '代码')
    if (selected.startsWith(m) && selected.endsWith(m) && selected.length > 2 * m.length)
      insert(selected.slice(m.length, -m.length))
    else insert(m + inner + m, m.length, inner.length)
  } else if (command === 'link') {
    const label = selected || '链接文字'
    insert('[' + label + '](https://)', label.length + 3, 8)
  } else if (command === 'block') {
    const marks = selected.match(/`{3,}/g) || []
    const fence = '`'.repeat(Math.max(3, ...marks.map((s) => s.length + 1)))
    block(fence + '\n' + (selected || '代码') + '\n' + fence)
  } else if (command === 'table') {
    block('| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |')
  } else {
    const last = end.number > first.number && to === end.from ? end.number - 1 : end.number
    let counter = 1
    const lines = []
    for (let i = first.number; i <= last; i++) {
      const line = doc.line(i).text
      if (command.startsWith('h')) {
        const level = Number(command.slice(1))
        lines.push((level ? '#'.repeat(level) + ' ' : '') + line.replace(/^\s{0,3}#{1,6}(?:\s+|$)/, ''))
      } else if (command === 'quote') lines.push(line.startsWith('> ') ? line.slice(2) : '> ' + line)
      else
        lines.push(
          (command === 'bullets' ? '- ' : counter++ + '. ') + line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
        )
    }
    const insert = lines.join('\n')
    transact(view, {
      changes: { from: first.from, to: doc.line(last).to, insert },
      selection: { anchor: first.from + insert.length },
    })
  }
}

export function create(parent, { source, nonce, change, save }) {
  const mode = new Compartment(),
    lock = new Compartment()
  let live = true
  const view = new EditorView({
    parent,
    doc: source,
    extensions: [
      EditorView.cspNonce.of(nonce),
      EditorView.contentAttributes.of({ 'aria-label': '笔记正文', spellcheck: 'false' }),
      EditorView.lineWrapping,
      history(),
      markdown({ base: markdownLanguage }),
      keymap.of([
        {
          key: 'Mod-b',
          run: (v) => {
            format(v, 'bold', live)
            return true
          },
        },
        ...historyKeymap,
        ...defaultKeymap,
        indentWithTab,
      ]),
      mode.of(liveBlocks),
      lock.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) change()
      }),
    ],
  })
  const helpers = shortcuts(view, { format: (id) => format(view, id, live), save, live: () => live })
  const original = view.state.doc
  view.dispatch({ selection: { anchor: 0 } })
  return {
    shortcuts: helpers.show,
    format: (command) => format(view, command, live),
    getValue: () => view.state.doc.toString(),
    dirty: () =>
      !view.state.doc.eq(original) ||
      [...parent.querySelectorAll('.grid-input')].some((i) => i.value !== i.defaultValue),
    flush: () => parent.querySelector('.grid-input')?.blur(),
    lineCount: () => view.state.doc.lines,
    length: () => view.state.doc.length,
    historySize: () => ({ undo: undoDepth(view.state), redo: redoDepth(view.state) }),
    setLive(on) {
      if (live === on) return
      helpers.close()
      live = on
      view.dispatch({ effects: mode.reconfigure(on ? liveBlocks : syntaxHighlighting(markdownTheme)) })
    },
    setLocked(on) {
      view.dispatch({ effects: lock.reconfigure([EditorState.readOnly.of(on), EditorView.editable.of(!on)]) })
    },
    focus: () => {
      view.requestMeasure()
      view.focus()
    },
    destroy() {
      helpers.destroy()
      view.destroy()
    },
  }
}
export const viewFor = (node) => EditorView.findFromDOM(node)
