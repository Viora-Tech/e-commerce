/**
 * Customize's canvas for our OWN sections (`components/theme/liquid-design-mode.tsx`): how an edit
 * reaches the page without fetching all of it, like Shopify's editor.
 *
 * - Text typed into a setting is changed in place at once (`theme-design:text`, `liquid-design-text.ts`).
 * - A settings edit redraws just that section on the server (`theme-design:section`, a server
 *   action) and swaps it in (`DesignSectionSlot`); a late answer for an older edit is dropped.
 * - The page is fetched again only when the drafts are written and something needs it
 *   (`theme-design:refresh`): a section added, removed, moved or shown (`full`), or an edited
 *   section that could not be drawn on its own (it needs the page around it).
 * - A section removed in the editor disappears at once, before that refetch.
 *
 * On an imported theme (`imported`) these are our sections among the theme's own, which the canvas
 * draws, orders and removes itself: the page is then fetched again only for a section of ours it
 * does not hold yet.
 *
 * Browser only; no React.
 */
import type {
  DesignModeRefresh,
  DesignModeSectionRender,
  DesignModeText,
  DesignModeTiming,
} from '@commerce/core/theme-design-mode'
import {
  clearSectionOverride,
  markRefresh,
  nextSeq,
  setSectionOverride,
} from './design-section-overrides'
import { renderEditorSectionAction } from './editor-section-actions'
import { patchText, textPairs } from './liquid-design-text'

type OwnCanvasOptions = {
  token: string
  /** Fetches the whole page again (`router.refresh()`). */
  refresh: () => void
  /** Tells the editor how long an edit took to show. */
  timing: (message: DesignModeTiming) => void
  /** The page is an imported theme's. */
  imported?: boolean | undefined
}

const wrapper = (id: string) => document.getElementById(`shopify-section-${id}`)

/** A section wrapper the redraw left with nothing to see (no element, no words). */
export const drewNothing = (el: HTMLElement | null): boolean =>
  el != null && el.childElementCount === 0 && !el.textContent?.trim()

/** The editor's block is switched off with the eye: drawing nothing is right. */
const isHidden = (section: unknown) =>
  (section as { props?: { _hidden?: unknown } } | null)?.props?._hidden === true

/**
 * An imported theme hides headings until its reveal script marks them (`is-revealed`), and drawing
 * a section again can drop that mark: its headings are shown.
 */
function showHeadings(el: HTMLElement | null): void {
  for (const h of el?.querySelectorAll('h1, h2, h3') ?? []) {
    h.classList.add('is-revealed')
    if (h.querySelector('.heading-rise__inner')) h.classList.add('heading-rise')
  }
}

/** After the browser has painted the change. */
const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

export function createOwnCanvas({ token, refresh, timing, imported = false }: OwnCanvasOptions) {
  /** Sections whose last edit could not be drawn on their own: the next refresh fetches the page. */
  const stale = new Set<string>()
  /** The newest request per section. */
  const latest = new Map<string, number>()
  /** Sections still being drawn when the drafts were written: refetch if they fall back. */
  const awaitRefresh = new Set<string>()
  /** The sections the editor last named, and the ones it removed since (hidden here until refetch). */
  let named: Set<string> | null = null
  const removed = new Set<string>()

  const refetch = () => {
    markRefresh()
    stale.clear()
    awaitRefresh.clear()
    refresh()
  }

  return {
    /** The editor's sections now (`theme-design:state`): a removed one disappears at once. */
    sections(ids: ReadonlySet<string>) {
      for (const id of named ?? []) {
        if (ids.has(id)) continue
        const el = wrapper(id)
        if (el) el.style.setProperty('display', 'none', 'important')
        removed.add(id)
      }
      for (const id of removed) {
        if (!ids.has(id)) continue
        wrapper(id)?.style.removeProperty('display')
        removed.delete(id)
      }
      named = new Set(ids)
    },

    text({ sectionId, from, to }: DesignModeText) {
      const started = performance.now()
      const el = wrapper(sectionId)
      if (!el) return
      let changed = false
      for (const [before, after] of textPairs(document, from, to))
        changed = patchText(el, before, after) || changed
      if (changed)
        timing({
          type: 'theme-design:timing',
          kind: 'text',
          sectionId,
          ms: performance.now() - started,
        })
    },

    async section({ sectionId, template, section }: DesignModeSectionRender) {
      const started = performance.now()
      const seq = nextSeq()
      latest.set(sectionId, seq)
      const result = await renderEditorSectionAction(token, template, section).catch(() => null)
      if (latest.get(sectionId) !== seq) return
      // Kept until the drawn copy is checked, so drafts written meanwhile wait for the answer.
      const done = () => {
        if (latest.get(sectionId) === seq) latest.delete(sectionId)
      }
      const fallBack = () => {
        done()
        stale.add(sectionId)
        if (awaitRefresh.has(sectionId)) refetch()
      }
      if (!result || 'fallback' in result) {
        fallBack()
        return
      }
      setSectionOverride(sectionId, result.node, seq)
      await painted()
      if (imported) showHeadings(wrapper(sectionId))
      // Never leave a hole: a shown section that came back empty keeps the page's copy and the
      // page is fetched again (now, if the drafts are already written, else when they are).
      if (!isHidden(section) && drewNothing(wrapper(sectionId))) {
        clearSectionOverride(sectionId, seq)
        fallBack()
        return
      }
      done()
      // Carousels count their slides on a resize: a slide just added or removed changes the dots.
      window.dispatchEvent(new Event('resize'))
      awaitRefresh.delete(sectionId)
      timing({
        type: 'theme-design:timing',
        kind: 'section',
        sectionId,
        ms: performance.now() - started,
      })
    },

    /** The drafts were written: fetch the page only if something on it needs that. */
    written({ full, sections }: DesignModeRefresh) {
      const edited = sections ?? []
      const layout = imported
        ? full === true && [...(named ?? [])].some((id) => !wrapper(id))
        : full || sections === undefined
      if (layout || edited.some((id) => stale.has(id))) {
        refetch()
        return
      }
      for (const id of edited) if (latest.has(id)) awaitRefresh.add(id)
    },
  }
}
