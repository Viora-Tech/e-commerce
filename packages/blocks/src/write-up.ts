/**
 * SOURCE OF TRUTH KEYWORDS: product write-up, numbered parts, writeUp, in the box
 * WHAT:  A product description as an opening and numbered parts, and a "one per line" field as
 *        label and value rows.
 * WHY:   Descriptions here are spec sheets in prose: headings (or a bold line and a break) start
 *        each part, and "Label: value" lines under a bold line read best as rows. The Waimers
 *        theme's `_product-description.liquid`, over our Lexical documents.
 * WHERE: `components/blocks-kit/product-page/kit-product-write-up.tsx`. Pure.
 */
import { IS_BOLD, type RichTextValue } from '@commerce/richtext'

type Node = RichTextValue['root']
export type WriteUpRow = { label: string; value: string }
export type WriteUpPart = { title: string; nodes: Node[]; rows: WriteUpRow[] }
export type WriteUp = { intro: Node[]; parts: WriteUpPart[] }

const textOf = (node: Node): string =>
  typeof node.text === 'string' ? node.text : (node.children ?? []).map(textOf).join('')

/** "Label: value", a bullet before it dropped; a line without a colon is a bare value. */
export function labelRow(line: string): WriteUpRow | null {
  const clean = line.replace(/^\s*[-•]\s*/, '').trim()
  if (!clean) return null
  const colon = clean.indexOf(':')
  return colon > 0
    ? { label: clean.slice(0, colon).trim(), value: clean.slice(colon + 1).trim() }
    : { label: '', value: clean }
}

export const labelRows = (text: string): WriteUpRow[] =>
  text.split(/\r?\n/).flatMap((line) => labelRow(line) ?? [])

/** A paragraph that opens with a bold line and a break: its title and the lines after it. */
function titled(node: Node): { title: string; rows: WriteUpRow[] } | null {
  if (node.type !== 'paragraph') return null
  const lines: Node[][] = [[]]
  for (const child of node.children ?? []) {
    if (child.type === 'linebreak') lines.push([])
    else lines.at(-1)?.push(child)
  }
  const [first = [], ...rest] = lines
  const words = first.filter((n) => textOf(n).trim() !== '')
  const bold = words.length > 0 && words.every((n) => (Number(n.format) & IS_BOLD) !== 0)
  if (!bold || rest.length === 0) return null
  return {
    title: words.map(textOf).join('').trim(),
    rows: rest.flatMap((line) => labelRow(line.map(textOf).join('')) ?? []),
  }
}

export function writeUp(doc: RichTextValue): WriteUp {
  const out: WriteUp = { intro: [], parts: [] }
  for (const node of doc.root.children ?? []) {
    const bold = titled(node)
    if (node.type === 'heading') out.parts.push({ title: textOf(node).trim(), nodes: [], rows: [] })
    else if (bold) out.parts.push({ ...bold, nodes: [] })
    else if (node.type !== 'paragraph' || textOf(node).trim() !== '')
      (out.parts.at(-1)?.nodes ?? out.intro).push(node)
  }
  return out
}
