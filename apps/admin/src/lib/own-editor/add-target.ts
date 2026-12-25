/**
 * SOURCE OF TRUTH: where the canvas "+" adds a section. WHAT the storefront asks to add after (or
 * before) a section, or at the end of the page; `addTarget` turns that into the group root, its
 * part (header, main, footer) and the index. A block inside a section counts as its section (the
 * command bar's "Add section" after the selection). Plain logic.
 */
import type { EditorDoc, NodeId } from '@commerce/editor-core'

export type AddTarget = { root: NodeId; part: string; slot: string; index: number }

export function addTarget(
  doc: EditorDoc,
  section: NodeId | null,
  before: boolean,
): AddTarget | null {
  const roots = new Set(Object.values(doc.parts))
  let node = section ? doc.nodes[section] : undefined
  while (node && !roots.has(node.parent) && doc.nodes[node.parent]) node = doc.nodes[node.parent]
  if (!node || roots.has(node.id)) {
    const root = doc.parts.main
    if (!root) return null
    return {
      root,
      part: 'main',
      slot: 'content',
      index: doc.nodes[root]?.slots.content?.length ?? 0,
    }
  }
  const part = Object.entries(doc.parts).find(([, id]) => id === node.parent)?.[0]
  const list = doc.nodes[node.parent]?.slots[node.slot] ?? []
  const at = list.indexOf(node.id)
  if (!part || at < 0) return null
  return { root: node.parent, part, slot: node.slot, index: before ? at : at + 1 }
}
