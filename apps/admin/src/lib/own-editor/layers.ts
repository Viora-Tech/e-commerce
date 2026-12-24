/**
 * SOURCE OF TRUTH: Layers logic of the own editor that is not drawing. WHAT `movedInList` finds
 * the one row a drag moved (and the index `editor.move` wants); `rowName` a node's name in the
 * tree. Plain logic, no React.
 */
import type { EditorNode } from '@commerce/editor-core'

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
