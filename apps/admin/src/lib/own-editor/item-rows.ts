/**
 * SOURCE OF TRUTH: how the own editor writes a section's list items (announcements, slides,
 * social links) back. WHAT the shared helpers (`customize-item-blocks.ts`) return the section's
 * next props; `itemPatch` keeps only its settings (not the saved id, not keys that hold blocks),
 * so one `editor.setSettings` makes it one undo step. Plain logic.
 */
import type { EditorNode } from '@commerce/editor-core'

export function itemPatch(
  node: Pick<EditorNode, 'slots'>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(next).filter(([k]) => k !== 'id' && !(k in node.slots)))
}

/** A section's props as the shared helpers read them: settings plus the saved id. */
export const itemProps = (node: Pick<EditorNode, 'props' | 'sid'>): Record<string, unknown> => ({
  ...node.props,
  id: node.sid,
})
