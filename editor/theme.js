import { HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'

// CSS variables keep the existing document, undo history and selection intact on a theme change.
export const markdownTheme = HighlightStyle.define([
  { tag: tags.heading, fontWeight: 'bold', color: 'var(--accent-ink)' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], textDecoration: 'underline', color: 'var(--accent)' },
  { tag: [tags.meta, tags.comment, tags.contentSeparator], color: 'var(--muted)' },
  { tag: [tags.keyword, tags.labelName, tags.typeName], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.escape, tags.monospace], color: 'var(--code-string)' },
  { tag: [tags.atom, tags.number, tags.bool, tags.inserted], color: 'var(--code-value)' },
  { tag: [tags.deleted, tags.invalid], color: 'var(--danger)' },
])
