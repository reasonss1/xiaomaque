// Stored next to the Markdown table. Zero keeps the natural size.
export const gridLimits = { cols: 128, rows: 500, width: [64, 1200], height: [32, 600] }
export function parseLayout(code) {
  if (!code || code.length > 3200 || !/^\d+(,\d+)*;\d+(,\d+)*$/.test(code)) return null
  const [widths, heights] = code.split(';').map((axis) => axis.split(',').map(Number))
  const valid = (values, count, [min, max]) =>
    values.length <= count && values.every((n) => !n || (n >= min && n <= max))
  if (
    !valid(widths, gridLimits.cols, gridLimits.width) ||
    !valid(heights, gridLimits.rows, gridLimits.height)
  )
    return null
  return { widths, heights }
}
export function layoutComment(text) {
  const code = text.trim().match(/^<!--xmq-grid:([\d,;]+)-->$/)?.[1]
  return parseLayout(code) ? code : null
}
export function applyLayout(table, { widths, heights }) {
  const count = table.rows[0]?.cells.length
  if (!count || count > gridLimits.cols || table.rows.length > gridLimits.rows) return
  let cols = table.querySelector(':scope > colgroup')
  if (!cols) {
    cols = document.createElement('colgroup')
    for (let i = 0; i < count; i++) cols.append(document.createElement('col'))
    table.prepend(cols)
  }
  const fixed = widths.length === count && widths.every(Boolean)
  table.style.width = fixed ? widths.reduce((sum, w) => sum + w, 0) + 'px' : ''
  table.style.tableLayout = fixed ? 'fixed' : ''
  for (let i = 0; i < count; i++) cols.children[i].style.width = fixed ? widths[i] + 'px' : ''
  for (let i = 0; i < table.rows.length; i++) {
    table.rows[i].style.height = heights[i] ? heights[i] + 'px' : ''
  }
}
export function layoutTables(root) {
  for (const table of root.querySelectorAll('table[data-xmq-grid]')) {
    const layout = parseLayout(table.dataset.xmqGrid)
    if (!layout || table.parentNode.classList.contains('grid-scroll')) continue
    const scroll = document.createElement('div')
    scroll.className = 'grid-scroll'
    table.replaceWith(scroll)
    scroll.append(table)
    applyLayout(table, layout)
  }
}
