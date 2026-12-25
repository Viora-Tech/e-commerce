/**
 * SOURCE OF TRUTH: what each shortcut does in the own editor. WHAT `keyAction` maps a key press
 * to an editor action (or `save`, or null: not ours). Ctrl/Cmd+Z undo; Ctrl/Cmd+Shift+Z and
 * Ctrl/Cmd+Y redo; Ctrl/Cmd+S save; Ctrl/Cmd+K the command bar; Delete / Backspace remove the selected block (never a page's
 * one-of-a-kind section such as the header); Escape picks its parent, then nothing. Delete and
 * Escape leave text boxes alone. Plain logic, no React.
 */
import { SINGLE_SECTIONS } from '@commerce/core/theme'
import type { Editor } from '@commerce/editor-core'

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & {
  target: EventTarget | null
}

/** Focus is in something the member types in. */
function typing(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

export function keyAction(
  event: KeyLike,
  editor: Editor,
): (() => void) | 'save' | 'command' | null {
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (mod && !event.altKey) {
    if (key === 'z') return event.shiftKey ? () => editor.redo() : () => editor.undo()
    if (key === 'y') return () => editor.redo()
    if (key === 's') return 'save'
    if (key === 'k') return 'command'
    return null
  }
  if (event.altKey || typing(event.target)) return null
  const selected = editor.store.get().selected
  if (!selected) return null
  if (key === 'delete' || key === 'backspace') {
    const node = editor.node(selected)
    if (!node || SINGLE_SECTIONS.has(node.type)) return null
    return () => editor.remove(selected)
  }
  if (key === 'escape') {
    const parent = editor.node(editor.node(selected)?.parent ?? '')
    return () => editor.select(parent && parent.shape !== 'root' ? parent.id : null)
  }
  return null
}
