/** SOURCE OF TRUTH: Customize ↔ storefront canvas postMessage protocol —
 * The postMessage protocol between Customize and the storefront page it shows as its canvas for
 * an imported theme (Shopify's way: the preview IS the store page). The theme's JavaScript may only
 * run on the store's own address, never inside the admin, so the canvas is the storefront itself in
 * a frame, opened with a signed preview token and `?theme-design-mode=1`.
 *
 * - The storefront says `ready` once its bridge is listening, with the page it is on (again after
 *   any reload or a link followed inside it, so the editor can follow the page).
 * - Customize answers with `state`: every imported section on the page, in order, with the
 *   unsaved settings and names, which section and block are selected, and whether the Inspector
 *   is on. It sends `state` again on each change; the storefront works out what changed and fires
 *   Shopify's theme editor events (`shopify:section:load`, `:unload`, `:reorder`, `:select`,
 *   `:deselect`, `shopify:block:select`, `:deselect`) so the theme's scripts re-initialise.
 * - Inspector on: a click on a section sends `clicked` back and Customize selects it; the page
 *   draws the hover outline and name tab, and the selection's outline and toolbar, whose buttons
 *   send `action`. Hovering a section sends `hovered`; Customize sends `hover` for a Layers row.
 * - Inspector off: links work like on the store (the preview stays on), and `ready` tells the
 *   editor where they led.
 * - Our own themes use the same frame: `state` then only names the sections (ids are Puck ids,
 *   wrapped `#shopify-section-<id>` in design mode), and `refresh` re-fetches the page once the
 *   editor's drafts are written. Our own sections on an imported theme's page work the same way
 *   beside the theme's: named in `state` in page order with `placement: null`, edited by `text`
 *   and `section`.
 * - Keys: once the page is clicked, keyboard focus is in the frame (another origin), so the
 *   editor's own key listeners never hear a press. The page sends the editor's shortcut keys
 *   back as `key` (never while typing in a field or with text selected) and the editor replays
 *   them on its own document, so every shortcut works the same wherever focus is.
 */
export const THEME_DESIGN_MODE_PARAM = 'theme-design-mode'

/** One section as Customize has it now. */
export type DesignModeSection = {
  /**
   * Shopify's `section.id` (`template--123__hero`), or the Puck id of one of our own sections; the
   * page wraps it in `#shopify-section-<id>`.
   */
  id: string
  /**
   * The placement the storefront renders (`LiquidSectionPlacement`); validated there. Null for one
   * of our own sections, which the server draws from the drafts.
   */
  placement: unknown
  /** The name Layers shows, for the canvas's name tab. */
  name?: string | undefined
  /** One per page (header, footer, main): the toolbar offers no Duplicate or Delete. */
  locked?: boolean | undefined
}

export type DesignModeSelection = { sectionId: string; blockId: string | null } | null

/**
 * Our own theme's block (one list item of a section: an announcement, a slide, a social link)
 * as the page can recognise it without markup of its own: its words, links and picture files.
 * A click is matched to the innermost element that names exactly one block.
 */
export type DesignBlockSignature = {
  id: string
  texts: string[]
  links: string[]
  images: string[]
}

export type DesignModeReady = {
  type: 'theme-design:ready'
  /** The page the frame is on: path and query, without the preview's own params. */
  path?: string | undefined
}

export type DesignModeState = {
  type: 'theme-design:state'
  /** Sections by group (`template`, `header-group`, `footer-group`), each in page order. */
  zones: Record<string, DesignModeSection[]>
  selected: DesignModeSelection
  /** Inspector on (default): clicks select. Off: links navigate like on the store. */
  inspector?: boolean | undefined
  /**
   * Our own theme, a template with no sections: the words (in the editor's language) for the
   * placeholder the page draws between header and footer, whose button sends `add` with
   * `group: 'template'`. Absent while the template has sections.
   */
  empty?: { title: string; hint: string; add: string } | undefined
  /** Our own sections: each one's blocks, by section id, for clicks to select a block. */
  blocks?: Record<string, DesignBlockSignature[]> | undefined
}

export type DesignModeClicked = {
  type: 'theme-design:clicked'
  sectionId: string
  blockId: string | null
}

/** The selection toolbar's buttons, in the order both canvases show them (Figma 1229:163). */
export const DESIGN_ACTIONS = ['ask', 'duplicate', 'hide', 'remove'] as const
export type DesignAction = (typeof DESIGN_ACTIONS)[number]

export type DesignModeAction = {
  type: 'theme-design:action'
  action: DesignAction
  sectionId: string
}

/**
 * The + on a section's edge in the page was clicked: the editor opens its Add popover beside
 * `rect` (the +, in the page's viewport pixels) to add after that section, or before it.
 */
export type DesignModeAdd = {
  type: 'theme-design:add'
  sectionId: string
  rect: { x: number; y: number; width: number; height: number }
  /** The + was on the section's top edge: add before it. */
  before?: boolean | undefined
  /** `template`: the empty page's button: add at the end of the template (`sectionId` unused). */
  group?: 'template' | undefined
}

/** The pointer over a section in the page (null: over none). */
export type DesignModeHovered = { type: 'theme-design:hovered'; sectionId: string | null }

/** A Layers row hovered in the editor: outline its section in the page (null: none). */
export type DesignModeHover = { type: 'theme-design:hover'; sectionId: string | null }

/** The Preview button beside a section's Animation: play that entrance once on the page. */
export type DesignModePlay = { type: 'theme-design:play'; sectionId: string; animation: string }

/** An imported theme's page: show it in this mode, whatever its script chose; nothing is saved. */
export type DesignModeMode = { type: 'theme-design:mode'; mode: 'light' | 'dark' }

/**
 * Our own themes: the editor wrote its drafts. The page fetches itself again (keeping its scroll)
 * only when it has to: `full` (a section was added, removed, moved or shown since the last
 * refresh), or one of `sections` (the ones edited since) could not be drawn on its own
 * (`theme-design:section` fell back). A settings-only edit was already drawn by `section`. An
 * imported theme's sections come with `state` instead.
 */
export type DesignModeRefresh = {
  type: 'theme-design:refresh'
  full?: boolean | undefined
  sections?: string[] | undefined
}

/**
 * Our own themes: one section's settings changed (nothing added, removed or moved). The page
 * draws just that section again from `section` (its stored block, unsaved settings included) and
 * swaps it in, without fetching the whole page; a late answer for an older edit is dropped.
 * `template` is the template the section belongs to (`header`, `footer` or the open one).
 */
export type DesignModeSectionRender = {
  type: 'theme-design:section'
  sectionId: string
  template: string
  section: unknown
}

/**
 * Our own themes: a text setting changed from `from` to `to` (a heading typed into). The page
 * changes the matching words in that section at once, before `section` redraws it, so typing
 * shows on the canvas with no round trip. Only an unambiguous match is changed.
 */
export type DesignModeText = {
  type: 'theme-design:text'
  sectionId: string
  from: string
  to: string
}

/** How long the page took to show an edit, for the editor's console (measuring the canvas). */
export type DesignModeTiming = {
  type: 'theme-design:timing'
  kind: 'text' | 'section' | 'refresh'
  ms: number
  sectionId?: string | undefined
}

/**
 * A shortcut key pressed while focus was in the page (`designKeyOf`): the editor replays it on its
 * own document, so Delete, undo and the rest work after a click on the canvas.
 */
export type DesignModeKey = {
  type: 'theme-design:key'
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/**
 * The own editor (`@commerce/editor-core`): a section or block was selected there. The page
 * outlines it and scrolls to it, without a whole `state` (null: nothing selected).
 */
export type DesignModeSelect = {
  type: 'theme-design:select'
  sectionId: string | null
  blockId: string | null
}

/**
 * The own editor: one template's sections were reordered (none added or removed). The page moves
 * the section elements in place, before the drafts are written and it fetches itself.
 */
export type DesignModeReorder = { type: 'theme-design:reorder'; template: string; order: string[] }

export type DesignModeMessage =
  | DesignModeSelect
  | DesignModeReorder
  | DesignModeKey
  | DesignModeReady
  | DesignModeState
  | DesignModeClicked
  | DesignModeAction
  | DesignModeAdd
  | DesignModeHovered
  | DesignModeHover
  | DesignModePlay
  | DesignModeMode
  | DesignModeRefresh
  | DesignModeSectionRender
  | DesignModeText
  | DesignModeTiming

const TYPES = new Set([
  'theme-design:select',
  'theme-design:reorder',
  'theme-design:key',
  'theme-design:ready',
  'theme-design:state',
  'theme-design:clicked',
  'theme-design:action',
  'theme-design:add',
  'theme-design:hovered',
  'theme-design:hover',
  'theme-design:play',
  'theme-design:mode',
  'theme-design:refresh',
  'theme-design:section',
  'theme-design:text',
  'theme-design:timing',
])

export function isDesignModeMessage(data: unknown): data is DesignModeMessage {
  if (typeof data !== 'object' || data === null) return false
  return TYPES.has(String((data as { type?: unknown }).type))
}

export function isDesignAction(value: unknown): value is DesignAction {
  return (DESIGN_ACTIONS as readonly unknown[]).includes(value)
}

/** The preview's own query params, never part of the page the editor follows. */
export const DESIGN_FRAME_PARAMS = ['theme-preview', THEME_DESIGN_MODE_PARAM] as const

/**
 * The page Customize frames: the store page with its preview token and design mode on. `path`
 * may carry its own query (`/products/x?view=alt`).
 */
export function designModeUrl(origin: string, token: string, path = '/'): string {
  const join = path.includes('?') ? '&' : '?'
  return `${origin}${path}${join}theme-preview=${encodeURIComponent(token)}&${THEME_DESIGN_MODE_PARAM}=1`
}

/** A page address inside the frame without the preview's own params: `/x?view=a`. */
export function designFramePage(pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  for (const p of DESIGN_FRAME_PARAMS) params.delete(p)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat'
>

/** With Cmd/Ctrl: undo, redo, duplicate, copy, paste, hide (with Shift), save, command bar. */
const MOD_KEYS = new Set(['z', 'y', 'd', 'c', 'v', 'h', 's', 'k'])
/** Without a modifier: rename, remove, deselect, add section, shortcuts, devices, full view. */
const PLAIN_KEYS = new Set(['f2', 'delete', 'backspace', 'escape', '/', '?', '1', '2', '3', '\\'])

/**
 * The editor's shortcut a key press in the page stands for, as the message to send the editor,
 * or null to leave the key to the page: a press in a field (`editable`), Cmd/Ctrl+C with text
 * selected (`selection`, a real copy), a held-down repeat, and every other key stay on the page.
 */
export function designKeyOf(
  e: KeyPress,
  { editable, selection }: { editable: boolean; selection: boolean },
): DesignModeKey | null {
  if (editable || e.repeat) return null
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  let shortcut = false
  if (e.altKey) shortcut = !mod && (key === 'arrowup' || key === 'arrowdown')
  else if (mod) shortcut = MOD_KEYS.has(key) && (key !== 'c' || !selection)
  else shortcut = PLAIN_KEYS.has(key)
  if (!shortcut || (selection && (key === 'delete' || key === 'backspace'))) return null
  return {
    type: 'theme-design:key',
    key: e.key,
    code: e.code,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    shiftKey: e.shiftKey,
    altKey: e.altKey,
  }
}

/** A `theme-design:key` message as sent by the page, every field of the right type. */
export function isDesignKey(data: unknown): data is DesignModeKey {
  if (typeof data !== 'object' || data === null) return false
  const d = data as Record<string, unknown>
  return (
    d.type === 'theme-design:key' &&
    typeof d.key === 'string' &&
    typeof d.code === 'string' &&
    ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'].every((k) => typeof d[k] === 'boolean')
  )
}
