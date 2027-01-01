import { THEME_FONT_IDS, THEME_FONTS } from '@commerce/core/theme'
import type { Data, PuckAction } from '@puckeditor/core'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { requestKeepSelection } from '@/lib/customize-canvas-events'
import { prefersReducedMotion, scrollToSection } from '@/lib/customize-canvas-motion'
import { type CustomizeDoc, MAIN_ZONE } from '@/lib/customize-doc'
import { locateBlock, zoneItems } from '@/lib/customize-slots'

/** Curated Google Fonts for picker samples and the preview (the storefront self-hosts them). */
export const FONT_SAMPLES = `https://fonts.googleapis.com/css2?${THEME_FONT_IDS.map(
  (id) => `family=${THEME_FONTS[id].google}`,
).join('&')}&display=swap`

/** Save's only refusal is a connected setting whose source is gone; its message names it. */
export const isSourceError = (err: unknown): err is Error =>
  err instanceof Error && (err as { code?: unknown }).code === 'BAD_REQUEST'

/**
 * Every way a section gets added — a click in the Add panel, the Sections
 * tree's "Add section" popover, or a card dragged onto the canvas — ends in
 * one Puck `insert` action, so this is the one place that brings the new
 * section into view. (Selection is already handled: a click selects it
 * itself, and Puck selects a dropped one.)
 */
export function revealInserted(action: PuckAction, next: { data: Data }): void {
  if (action.type !== 'insert') return
  const doc = next.data as unknown as CustomizeDoc
  const id = action.id ?? zoneItems(doc, action.destinationZone)[action.destinationIndex]?.props.id
  if (id) scrollToSection(id, prefersReducedMotion())
}

type Shown = { data: Data; ui: { itemSelector?: { index: number; zone?: string } | null } }

/**
 * Where the block selected before an undo or redo is after it, when Puck's history step brought
 * back another selection (the one from that moment, or none). Null when there is nothing to
 * correct: nothing was selected, the block is gone, or it still is the selection.
 */
export function keptSelection(prev: Shown, next: Shown): { index: number; zone: string } | null {
  const was = prev.ui.itemSelector
  if (!was) return null
  const idAt = (s: Shown, at: { index: number; zone?: string }) =>
    zoneItems(s.data as unknown as CustomizeDoc, at.zone ?? MAIN_ZONE)[at.index]?.props.id
  const id = idAt(prev, was)
  const now = next.ui.itemSelector
  if (!id || (now && idAt(next, now) === id)) return null
  return locateBlock(next.data as unknown as CustomizeDoc, id)
}

/** Every Puck action: a section just added is scrolled to, and undo keeps the selection. */
export function handlePuckAction(action: PuckAction, next: Shown, prev: Shown): void {
  revealInserted(action, next)
  // History steps are the only `set` actions the editor makes.
  const kept = action.type === 'set' ? keptSelection(prev, next) : null
  // After this action has landed: the store refuses a change from inside one.
  if (kept) queueMicrotask(() => requestKeepSelection(kept))
}

/** Two template refs name the same page. */
export const sameRef = (a: TemplateRefLike, b: TemplateRefLike) =>
  a.key === b.key && a.suffix === b.suffix

/** How long the first page may take before the loading screen says it could not be reached. */
export const LOAD_TIMEOUT_MS = 20_000

/** The canvas shows the default home page at desktop width: what the Themes page pictures. */
export const isDesktopHome = (loaded: { ref: TemplateRefLike } | null, device: string) =>
  loaded?.ref.key === 'home' && loaded.ref.suffix === '' && device === 'desktop'

type TemplateRefLike = { key: string; suffix: string }

/**
 * Whether the opened page has drafts kept from an earlier visit. On the editor's first load they
 * are named once, with Discard, so "Unsaved changes" never appears out of nowhere.
 */
export function leftoverDrafts(
  parts: readonly { draft: boolean }[],
  firstLoad: boolean,
  onDiscard: () => unknown,
  /** The bar's copy in the admin's language (`useCopy`); English when left out. */
  copy: { leftoverTitle: string; leftoverBody: string; discard: string } = customizeContent.bar,
): boolean {
  const leftover = parts.some((p) => p.draft)
  if (leftover && firstLoad) {
    toast.message(copy.leftoverTitle, {
      description: copy.leftoverBody,
      duration: 12_000,
      action: { label: copy.discard, onClick: () => void onDiscard() },
    })
  }
  return leftover
}
