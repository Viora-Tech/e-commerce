/**
 * SOURCE OF TRUTH KEYWORDS: editor shortcuts, keyboard shortcuts dialog, help panel keys
 * WHAT:  Every keyboard shortcut of the theme editor, as the Help panel and the shortcuts
 *        dialog list them (Figma 381:8563, 392:10617), and the editor-level keys this module
 *        itself recognises: save, rename, the command bar, add section, the shortcuts dialog and the
 *        three devices and Fit to window. Redo is also ⌘/Ctrl ⇧ Z (Puck's).
 * WHY:   One list, so the panel, the dialog and the handlers can't drift apart. Selection keys
 *        (duplicate, copy, paste, hide, move, remove, deselect) live in `customize-hotkeys.tsx`,
 *        undo/redo are Puck's, full view is `full-view-exit.tsx`.
 */

type ShortcutId =
  | 'undo'
  | 'redo'
  | 'save'
  | 'addSection'
  | 'duplicate'
  | 'copy'
  | 'paste'
  | 'hide'
  | 'move'
  | 'remove'
  | 'deselect'
  | 'device'
  | 'fitZoom'
  | 'fullView'
  | 'shortcuts'
  | 'commandBar'
  | 'rename'

/** The dialog's groups (Figma "Editor sidebars · Shopify copy", frame 19). */
export type ShortcutGroup = 'general' | 'editing' | 'view'

/** ⌘H hides the whole app on a Mac, so it takes Shift there; Ctrl H elsewhere (⇧ works too). */
const hideKeys = (mod: string) => (mod === '⌘' ? `${mod} ⇧ H` : `${mod} H`)

/** The keys beside each item of a Layers row's menu (Figma frame 53). */
export const ROW_KEYS = {
  rename: () => 'F2',
  duplicate: (mod: string) => `${mod} D`,
  copy: (mod: string) => `${mod} C`,
  paste: (mod: string) => `${mod} V`,
  moveUp: () => 'Alt ↑',
  moveDown: () => 'Alt ↓',
  hide: hideKeys,
  remove: () => 'Delete',
} satisfies Record<string, (mod: string) => string>

/**
 * The keys to press for each shortcut, as shown (one key cap per space-separated key); `mod` is
 * ⌘ on a Mac and Ctrl elsewhere. In the dialog's order: General, Editing, View.
 */
export const SHORTCUTS: { id: ShortcutId; group: ShortcutGroup; keys: (mod: string) => string }[] =
  [
    { id: 'save', group: 'general', keys: (mod) => `${mod} S` },
    { id: 'undo', group: 'general', keys: (mod) => `${mod} Z` },
    { id: 'redo', group: 'general', keys: (mod) => `${mod} Y` },
    { id: 'commandBar', group: 'general', keys: (mod) => `${mod} K` },
    { id: 'shortcuts', group: 'general', keys: () => '?' },
    { id: 'addSection', group: 'editing', keys: () => '/' },
    { id: 'rename', group: 'editing', keys: () => 'F2' },
    { id: 'duplicate', group: 'editing', keys: (mod) => `${mod} D` },
    { id: 'copy', group: 'editing', keys: (mod) => `${mod} C` },
    { id: 'paste', group: 'editing', keys: (mod) => `${mod} V` },
    { id: 'hide', group: 'editing', keys: hideKeys },
    { id: 'move', group: 'editing', keys: () => 'Alt ↑ ↓' },
    { id: 'remove', group: 'editing', keys: () => 'Delete' },
    { id: 'deselect', group: 'editing', keys: () => 'Esc' },
    { id: 'device', group: 'view', keys: () => '1 2 3' },
    { id: 'fitZoom', group: 'view', keys: (mod) => `${mod} 0` },
    { id: 'fullView', group: 'view', keys: () => '\\' },
  ]

export type EditorKey =
  | 'save'
  | 'commandBar'
  | 'addSection'
  | 'shortcuts'
  | 'desktop'
  | 'tablet'
  | 'mobile'
  | 'fitZoom'
  | 'rename'

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

const DEVICE_KEYS: Record<string, EditorKey> = { '1': 'desktop', '2': 'tablet', '3': 'mobile' }

/** Which editor-level shortcut a key press is, if any. Callers skip presses made while typing. */
export function editorKeyOf(e: KeyLike): EditorKey | null {
  const mod = e.metaKey || e.ctrlKey
  if (e.altKey) return null
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') return 'commandBar'
  if (mod && !e.shiftKey && e.key === '0') return 'fitZoom'
  if (mod) return !e.shiftKey && e.key.toLowerCase() === 's' ? 'save' : null
  if (e.key === 'F2' && !e.shiftKey) return 'rename'
  if (e.key === '/') return 'addSection'
  if (e.key === '?') return 'shortcuts'
  return e.shiftKey ? null : (DEVICE_KEYS[e.key] ?? null)
}
