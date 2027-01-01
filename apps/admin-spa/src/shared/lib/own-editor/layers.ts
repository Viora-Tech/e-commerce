/**
 * SOURCE OF TRUTH: Layers logic of the own editor that is not drawing. WHAT `movedInList` finds
 * the one row a drag moved (and the index `editor.move` wants); `rowName` a node's name in the
 * tree; `rowLabel` that name plus a nested block's own words, as the Puck editor's Layers shows
 * them ("Heading – The Glasspad Lab", `customize-row-detail.ts`). Plain logic, no React.
 */
import type { TemplateSection } from '@commerce/core/theme'
import { type EditorDoc, type EditorNode, type NodeId, storedOf } from '@commerce/editor-core'
import { rowDetail, slideRow, wordsAsName } from '../customize-row-detail'

/**
 * The row a single drag moved, from the list before and after, with its index in the new list
 * (which is the index `editor.move` takes: the list without the row). Null: same order.
 */
export function movedInList(
  before: readonly string[],
  after: readonly string[],
): { id: string; index: number } | null {
  const i = before.findIndex((id, at) => id !== after[at])
  if (i === -1) return null
  // The first row out of place moved down when the next one took its spot; else one moved up.
  if (after[i] === before[i + 1]) {
    const id = before[i] as string
    return { id, index: after.indexOf(id) }
  }
  return { id: after[i] as string, index: i }
}

/** A node's name in Layers: the merchant's own (`_name`) or its type's label. */
export function rowName(node: EditorNode | undefined, labelOf: (type: string) => string): string {
  if (!node) return ''
  const custom = node.props._name
  if (typeof custom === 'string' && custom.trim()) return custom.trim()
  const heading = node.shape === 'liquid' ? node.props.heading : undefined
  return typeof heading === 'string' && heading.trim() ? heading.trim() : labelOf(node.type)
}

type Titled = readonly { handle: string; title: string }[] | null | undefined

/**
 * A row's name and the words shown after it. Sections (rows straight under Header, Template or
 * Footer) keep just their name; a block inside one adds what it says, its product, menu or picture
 * ("Text – Get drops first"), or its number for an empty slide ("Slide 2"). Liquid blocks keep
 * their name.
 */
export function rowLabel(
  doc: EditorDoc,
  id: NodeId,
  labelOf: (type: string) => string,
  menus?: Titled,
  collections?: Titled,
): { name: string; detail: string | null } {
  const node = doc.nodes[id]
  const name = rowName(node, labelOf)
  const parent = node ? doc.nodes[node.parent] : undefined
  if (node?.shape !== 'puck' || !parent || parent.shape === 'root')
    return { name, detail: null }
  const block = storedOf(doc, id) as unknown as TemplateSection
  const index = parent.slots[node.slot]?.indexOf(id) ?? 0
  return wordsAsName(
    slideRow(name, block, index, rowDetail(name, block, menus, collections)),
    block,
  )
}
