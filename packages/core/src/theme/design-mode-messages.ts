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
 *   editor's drafts are written.
 */
export const THEME_DESIGN_MODE_PARAM = 'theme-design-mode'

/** One imported section as Customize has it now. */
export type DesignModeSection = {
  /** Shopify's `section.id` (`template--123__hero`); the page wraps it in `#shopify-section-<id>`. */
  id: string
  /** The placement the storefront renders (`LiquidSectionPlacement`); validated there. */
  placement: unknown
  /** The name Layers shows, for the canvas's name tab. */
  name?: string | undefined
  /** One per page (header, footer, main): the toolbar offers no Duplicate or Delete. */
  locked?: boolean | undefined
}

export type DesignModeSelection = { sectionId: string; blockId: string | null } | null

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
}

export type DesignModeClicked = {
  type: 'theme-design:clicked'
  sectionId: string
  blockId: string | null
}

/** The selection toolbar's buttons. */
/** The selection toolbar's buttons, in the order both canvases show them (Figma 1229:163). */
export const DESIGN_ACTIONS = ['ask', 'duplicate', 'hide', 'remove'] as const
export type DesignAction = (typeof DESIGN_ACTIONS)[number]

export type DesignModeAction = {
  type: 'theme-design:action'
  action: DesignAction
  sectionId: string
}

/**
 * The "Add section" pill under a section in the page was clicked: the editor opens its Add
 * popover beside `rect` (the pill, in the page's viewport pixels) to add after that section.
 */
export type DesignModeAdd = {
  type: 'theme-design:add'
  sectionId: string
  rect: { x: number; y: number; width: number; height: number }
}

/** The pointer over a section in the page (null: over none). */
export type DesignModeHovered = { type: 'theme-design:hovered'; sectionId: string | null }

/** A Layers row hovered in the editor: outline its section in the page (null: none). */
export type DesignModeHover = { type: 'theme-design:hover'; sectionId: string | null }

/**
 * Our own themes: the editor wrote its drafts, so the page fetches itself again (keeping its
 * scroll) and shows the unsaved edits. An imported theme's sections come with `state` instead.
 */
export type DesignModeRefresh = { type: 'theme-design:refresh' }

export type DesignModeMessage =
  | DesignModeReady
  | DesignModeState
  | DesignModeClicked
  | DesignModeAction
  | DesignModeAdd
  | DesignModeHovered
  | DesignModeHover
  | DesignModeRefresh

const TYPES = new Set([
  'theme-design:ready',
  'theme-design:state',
  'theme-design:clicked',
  'theme-design:action',
  'theme-design:add',
  'theme-design:hovered',
  'theme-design:hover',
  'theme-design:refresh',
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
