import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import { Grip } from './drag.js'
import { blocks, tableRows } from './markdown.js'
import { Grid } from './table.js'

// Keep long documents responsive. Only build block widgets near the viewport.
// Block replacements must be supplied by a StateField, before view measurement.
const windowChanged = StateEffect.define()
const margin = 12000
function decorate(state, from, to) {
  const tree = syntaxTree(state)
  const decos = [],
    atomic = []
  for (const block of blocks(state.doc, tree, from, to)) {
    if (!block.movable || (block.to >= tree.length && tree.length < state.doc.length)) continue
    if (block.type === 'Table') {
      const rows = tableRows(state.doc, block)
      if (rows) {
        const widget = new Grid(state.doc, block, rows)
        const replace = Decoration.replace({ widget, block: true, inclusive: false }).range(
          block.from,
          block.to
        )
        decos.push(replace)
        atomic.push(replace)
        continue
      }
    }
    const level = block.type.match(/Heading(\d)/)?.[1]
    if (level) decos.push(Decoration.line({ class: 'block-heading block-h' + level }).range(block.from))
    if (block.type === 'FencedCode' || block.type === 'CodeBlock' || block.type === 'Blockquote') {
      const kind = block.type === 'Blockquote' ? 'block-quote' : 'block-code'
      const first = state.doc.lineAt(Math.max(from, block.from)).number
      const last = state.doc.lineAt(Math.min(to, state.doc.length, block.to)).number
      for (let i = first; i <= last; i++)
        decos.push(Decoration.line({ class: kind }).range(state.doc.line(i).from))
    }
    decos.push(Decoration.widget({ widget: new Grip(block.from), side: -1 }).range(block.from))
  }
  return { from, to, widgets: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) }
}
const field = StateField.define({
  create: (state) => decorate(state, 0, margin * 2),
  update(prev, tr) {
    const effect = tr.effects.find((e) => e.is(windowChanged))
    if (!effect && !tr.docChanged && syntaxTree(tr.state) === syntaxTree(tr.startState)) return prev
    const { from, to } = effect?.value ?? prev
    return decorate(tr.state, Math.min(from, tr.state.doc.length), to)
  },
  provide: (f) => [
    EditorView.decorations.from(f, (value) => value.widgets),
    EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
  ],
})
const watch = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.schedule(view)
    }
    update(update) {
      if (update.viewportChanged || update.docChanged) this.schedule(update.view)
    }
    schedule(view) {
      const { from, to } = view.viewport
      const prev = view.state.field(field)
      if (
        (prev.from === 0 || from >= prev.from + margin / 3) &&
        (prev.to >= view.state.doc.length || to <= prev.to - margin / 3)
      )
        return
      cancelAnimationFrame(this.frame)
      this.frame = requestAnimationFrame(() => {
        const { from, to } = view.viewport
        view.dispatch({ effects: windowChanged.of({ from: Math.max(0, from - margin), to: to + margin }) })
      })
    }
    destroy() {
      cancelAnimationFrame(this.frame)
    }
  }
)
export const liveBlocks = [field, watch]
