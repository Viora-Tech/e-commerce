/**
 * A stylesheet as a small tree a page's copy is written from without a CSS parser
 * (`src/lib/page-styles/filter.ts`): text that is always kept, rules with the classes they need,
 * and at-rules (`@layer`, `@media`...) with their rules inside. Order is the stylesheet's own.
 */
import { postcss } from './compile-css.mjs'
import { classAlternatives } from './selector-classes.mjs'

/** At-rules that hold rules to choose from; anything else (`@keyframes`, `@property`) is text. */
const GROUPS = new Set(['layer', 'media', 'supports', 'container'])

/**
 * The tree of `css`. `indexOf(className)` numbers a class. A node is a string (always kept),
 * `[needs, text]` (kept when one list in `needs` is all there) or `{ at, nodes }`.
 */
export function ruleTree(css, indexOf) {
  const read = (nodes) => {
    const out = []
    const always = (text) => {
      if (typeof out.at(-1) === 'string') out[out.length - 1] += text
      else out.push(text)
    }
    for (const node of nodes) {
      if (node.type === 'comment') continue
      if (node.type === 'atrule' && GROUPS.has(node.name) && node.nodes) {
        out.push({ at: `@${node.name} ${node.params}`.trim(), nodes: read(node.nodes) })
        continue
      }
      const text = node.type === 'atrule' && !node.nodes ? `${node};` : `${node}`
      const needs = node.type === 'rule' ? classAlternatives(node.selector) : [[]]
      if (needs.some((classes) => classes.length === 0)) always(text)
      else out.push([needs.map((classes) => classes.map(indexOf)), text])
    }
    return out
  }
  return read(postcss.parse(css).nodes)
}
