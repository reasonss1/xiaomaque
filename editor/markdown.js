import { gridLimits, layoutComment, parseLayout } from '../static/table-layout.js'

// Top-level syntax nodes keep nested quotes, fenced code and lists together.
export function blocks(doc, tree, from = 0, to = doc.length) {
  const result = []
  const head = doc.line(1).text.trim()
  let body = 0
  if (head === '---' || head === '+++') {
    const header = doc.sliceString(0, Math.min(65536, doc.length))
    const match = /^(---|\+\+\+)[ \t]*\n[\s\S]*?\n(?:\1|\.\.\.)[ \t]*(?:\n|$)/.exec(header)
    if (match) body = match[0].length
  }
  for (let node = tree.topNode.childAfter(from); node && node.from <= to; node = node.nextSibling) {
    let start = doc.lineAt(node.from).from
    const end = doc.lineAt(node.to)
    // Do not attach drag handles inside YAML front matter, including Setext headings.
    if (start < body) continue
    let layout
    if (node.name === 'Table' && start > 0) {
      const prev = doc.lineAt(start - 1)
      const code = layoutComment(prev.text)
      if (code && node.prevSibling?.name === 'CommentBlock' && node.prevSibling.from >= prev.from) {
        layout = parseLayout(code)
        start = prev.from
      }
    }
    if (
      node.name === 'CommentBlock' &&
      node.nextSibling?.name === 'Table' &&
      doc.lineAt(node.nextSibling.from).from === end.to + 1 &&
      layoutComment(end.text)
    )
      continue
    const unclosed =
      node.name === 'FencedCode' &&
      (node.lastChild?.name !== 'CodeMark' || node.lastChild.from === node.firstChild.from)
    const movable =
      !unclosed &&
      /^(Paragraph|Table|ATXHeading[1-6]|SetextHeading[12]|BulletList|OrderedList|Blockquote|FencedCode|CodeBlock|HorizontalRule)$/.test(
        node.name
      )
    result.push({
      type: node.name,
      from: start,
      to: end.to,
      content: doc.lineAt(node.from).from,
      layout,
      movable,
    })
  }
  return result
}

// Positions are offsets into the original line, including optional edge pipes.
// Treat an escaped pipe as content. Preserve whitespace outside each edit.
export function splitCells(line) {
  const pipes = []
  let slash = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '|' && !slash) pipes.push(i)
    slash = line[i] === '\\' && !slash
  }
  if (!pipes.length) return []
  if (line.slice(0, pipes[0]).trim()) pipes.unshift(-1)
  if (line.slice(pipes.at(-1) + 1).trim()) pipes.push(line.length)
  return pipes.slice(1).map((right, i) => {
    const left = pipes[i] + 1
    const raw = line.slice(left, right)
    const text = raw.trim()
    const from = left + (text ? raw.length - raw.trimStart().length : Math.floor(raw.length / 2))
    return { from, to: from + text.length, text }
  })
}

export function escapeCell(text) {
  return text.replace(/(\\*)\|/g, (match, slashes) => (slashes.length % 2 ? match : slashes + '\\|'))
}

export function tableRows(doc, block) {
  const start = doc.lineAt(block.content).number
  const end = doc.lineAt(block.to).number
  if (end - start > gridLimits.rows || block.to - block.content > 128 * 1024) return null
  const rows = []
  let count
  for (let i = start; i <= end; i++) {
    const line = doc.line(i)
    const cells = splitCells(line.text)
    if (!count) count = cells.length
    if (!count || count > gridLimits.cols || count * (end - start) > 2500 || count !== cells.length)
      return null
    if (i === start + 1) {
      if (cells.some((cell) => !/^:?-+:?$/.test(cell.text))) return null
      continue
    }
    rows.push(cells.map(({ from, to, text }) => ({ text, from: line.from + from, to: line.from + to })))
  }
  return rows
}

// Only replace the affected Markdown, never serialize the rendered DOM.
export function reorder(doc, items, index, before) {
  if (before === index || before === index + 1 || before < 0 || before > items.length) return null
  const first = Math.min(index, before),
    last = Math.max(index, before - 1)
  const part = items.slice(first, last + 1)
  if (part.some((b) => !b.movable)) return null
  const text = part.map((b) => doc.sliceString(b.from, b.to))
  const gaps = []
  for (let i = 1; i < part.length; i++) {
    const gap = doc.sliceString(part[i - 1].to, part[i].from)
    if (!gap.includes('\n') || gap.trim()) return null
    gaps.push(gap.includes('\n\n') ? gap : gap + '\n')
  }
  const [moved] = text.splice(index - first, 1)
  const target = before > index ? text.length : 0
  text.splice(target, 0, moved)
  const from = part[0].from,
    to = part.at(-1).to
  const body = text.map((s, i) => s + (gaps[i] ?? '')).join('')
  // Preserve a paragraph boundary when a heading or quote used to separate two lines.
  const prefix = first > 0 && items[first - 1].to === from - 1 ? '\n' : ''
  const suffix = items[last + 1]?.from === to + 1 ? '\n' : ''
  return {
    changes: { from, to, insert: prefix + body + suffix },
    selection: { anchor: from + prefix.length + (target ? body.length - moved.length : 0) },
  }
}
