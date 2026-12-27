'use client'

import { playEntrance } from '@commerce/blocks/entrance'
import {
  type DesignAction,
  type DesignModeSelection,
  type DesignModeState,
  designFramePage,
  designKeyOf,
  isDesignModeMessage,
  THEME_DESIGN_MODE_PARAM,
} from '@commerce/core/theme-design-mode'
import { THEME_PREVIEW_PARAM } from '@commerce/core/theme-preview'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useTransition } from 'react'
import { isOpeningTab, openTabsAround } from '@/lib/design-open-tab'
import { createReveal } from '@/lib/design-reveal'
import { createEmptyPage } from '@/lib/liquid-design-empty'
import { designFrameHref } from '@/lib/liquid-design-links'
import {
  clickIntent,
  clickTarget,
  dropSecondCopies,
  isNative,
  placeSection,
  planDesignUpdate,
  removeSection,
  reorderSections,
  selectionEvents,
} from '@/lib/liquid-design-mode'
import {
  createDesignOverlay,
  inOverlay,
  nestedBlockAt,
  outlineTarget,
  pointedElement,
  sectionIdAt,
} from '@/lib/liquid-design-overlay'
import { createOwnCanvas } from '@/lib/own-design-canvas'

type LiquidDesignModeProps = {
  /** The admin's origin; the only sender whose messages are applied, the only one told of clicks. */
  adminOrigin: string
  /**
   * Our own theme: the page is drawn by the server from the drafts, so `state` only names the
   * sections and `refresh` fetches the page again; no Liquid is rendered here.
   */
  own?: boolean | undefined
}

/**
 * An empty column draws nothing on the store; here it gets a dashed box, so it can be seen and
 * clicked. Whole class strings, so Tailwind finds them.
 */
const EMPTY_COLUMNS = [
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:min-h-24',
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:rounded-lg',
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:outline-1',
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:-outline-offset-1',
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:outline-dashed',
  '[&_[data-slot=columns]_[data-slot=group]:not(:has([data-block-id]))]:outline-current/30',
]

const EDITABLE_TAGS = new Set(['input', 'textarea', 'select'])

/** A field the shopper types in, where every key stays on the page. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return EDITABLE_TAGS.has(target.tagName.toLowerCase()) || target.isContentEditable
}

/** Renders the editor's sections here, with their unsaved settings (`lib/liquid-editor-sections.ts`). */
async function renderSections(
  token: string,
  sections: DesignModeState['zones'][string],
): Promise<Record<string, string>> {
  if (sections.length === 0) return {}
  const res = await fetch(
    `/theme-actions/editor-sections?${THEME_PREVIEW_PARAM}=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path: window.location.pathname,
        sections: sections.map((s) => s.placement),
      }),
    },
  )
  if (!res.ok) throw new Error(`editor sections ${res.status}`)
  return (await res.json()) as Record<string, string>
}

/**
 * The storefront half of Customize's canvas: the real store page, in a frame the proxy opened in
 * design mode (a verified preview token, in a frame, `?theme-design-mode=1`). The theme's own
 * scripts run here on the store's address, never in the admin; this applies what the editor
 * sends, firing Shopify's theme editor events (`lib/liquid-design-mode.ts`), and draws the
 * editor's hover and selection marks (`lib/liquid-design-overlay.ts`).
 *
 * Inspector on (Shopify's rule, `clickIntent`): the first click on a section or block only selects
 * it in the editor; once it is selected, clicks work as on the store. Inspector off: every click
 * works as on the store. Store links open in the frame with the preview kept on, and the editor
 * follows (`theme-design:ready` carries the page).
 */
export default function LiquidDesignMode({ adminOrigin, own = false }: LiquidDesignModeProps) {
  // Hooks
  const router = useRouter()
  const [fetching, startFetching] = useTransition()
  /** An imported theme's page fetched itself again: put its sections back in order. */
  const settle = useRef<(() => void) | null>(null)
  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const token = query.get(THEME_PREVIEW_PARAM)
    if (!token || window.parent === window) return
    // Our own theme mounts this on every preview page: only Customize's canvas frame turns it on.
    if (own && query.get(THEME_DESIGN_MODE_PARAM) !== '1') return
    document.body.classList.add(...EMPTY_COLUMNS)
    let known = new Map<string, string>()
    let selected: DesignModeSelection = null
    let inspector = true
    /** Our own theme's blocks per section, for a click to select one (`clickTarget`). */
    let signatures: DesignModeState['blocks']
    let hovered: string | null = null
    let hoveredBlock: string | null = null
    /** The block's own element under the pointer, and the one last clicked (cards repeat ids). */
    let hoveredEl: Element | null = null
    let clicked: Element | null = null
    let queue = Promise.resolve()
    const post = (message: object) => window.parent.postMessage(message, adminOrigin)
    const overlay = createDesignOverlay(
      document,
      (action: DesignAction, sectionId) => post({ type: 'theme-design:action', action, sectionId }),
      (edge, r) =>
        post({
          type: 'theme-design:add',
          sectionId: edge.id,
          before: edge.side === 'top',
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        }),
    )

    /** The sections as the editor last named them, by group. */
    let zones: DesignModeState['zones'] = {}

    /**
     * An imported theme: fetches the page again for a section of ours it does not hold yet. The
     * theme's sections stay as drawn here, with what its scripts did to them (`settle`).
     */
    const refetchImported = () => {
      const kept = new Map<string, Element>()
      for (const id of known.keys()) {
        const el = document.getElementById(`shopify-section-${id}`)
        if (el) kept.set(id, el)
      }
      settle.current = () => {
        dropSecondCopies(document, kept)
        for (const sections of Object.values(zones))
          reorderSections(
            document,
            sections.map((s) => s.id),
          )
      }
      startFetching(() => router.refresh())
    }

    // Our own sections: edits reach the page one section at a time (`lib/own-design-canvas.ts`).
    const ownCanvas = createOwnCanvas({
      token,
      refresh: own ? () => router.refresh() : refetchImported,
      timing: post,
      imported: !own,
    })

    // Our own theme, an empty template: a placeholder between header and footer.
    const emptyPage = own
      ? createEmptyPage(document, (r) =>
          post({
            type: 'theme-design:add',
            sectionId: '',
            group: 'template',
            rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          }),
        )
      : null

    const reveal = createReveal(document)
    /** Our own section or nested block newly selected: scrolled to when it is off the screen. */
    const scrollToOwn = (next: DesignModeSelection) => {
      if (!next) return reveal.stop()
      if (next.sectionId === selected?.sectionId && next.blockId === selected.blockId) return
      if (next.blockId)
        openTabsAround(
          document.querySelector(
            `[id="shopify-section-${CSS.escape(next.sectionId)}"] [data-block-id="${CSS.escape(next.blockId)}"]`,
          ),
        )
      reveal.to(
        () => outlineTarget(document, next.sectionId, next.blockId, clicked),
        Boolean(next.blockId) && next.blockId !== next.sectionId,
      )
    }

    /** Our own theme: the marks follow the editor; the server draws the sections. */
    const mark = (state: DesignModeState) => {
      const next = state.selected?.sectionId ?? null
      scrollToOwn(state.selected)
      selected = state.selected
      const named = Object.values(state.zones).flat()
      ownCanvas.sections(new Set(named.map((s) => s.id)))
      emptyPage?.show(state.empty ?? null)
      overlay.setSections(
        new Map(named.map((s) => [s.id, { name: s.name ?? '', locked: s.locked === true }])),
      )
      overlay.setSelected(next, state.selected?.blockId ?? null, clicked)
    }

    const apply = async (state: DesignModeState) => {
      if (own) return mark(state)
      const named = Object.values(state.zones).flat()
      const natives = new Set(named.filter(isNative).map((s) => s.id))
      const isOwn = (sel: DesignModeSelection) => sel !== null && natives.has(sel.sectionId)
      zones = state.zones
      ownCanvas.sections(natives)
      const plan = planDesignUpdate(known, selected, state)
      for (const id of plan.remove) removeSection(document, id)
      const html = await renderSections(token, plan.render).catch(() => null)
      const next = new Map(plan.known)
      for (const sections of Object.values(state.zones)) {
        const order = sections.map((s) => s.id)
        for (const s of plan.render.filter((r) => order.includes(r.id))) {
          const part = html?.[s.id]
          if (part) placeSection(document, s, part, order)
          // Not drawn: try again on the next message.
          else if (known.has(s.id)) next.set(s.id, known.get(s.id) ?? '')
          else next.delete(s.id)
        }
        reorderSections(document, order)
      }
      // Shopify's events are for the theme's own sections; ours are scrolled to as on our themes.
      if (!isOwn(plan.deselect)) selectionEvents(document, plan.deselect, false)
      if (!isOwn(plan.select)) selectionEvents(document, plan.select, true)
      else scrollToOwn(state.selected)
      known = next
      selected = state.selected
      overlay.setSections(
        new Map(named.map((s) => [s.id, { name: s.name ?? '', locked: s.locked === true }])),
      )
      // Only our own sections' nested blocks are outlined on their own.
      overlay.setSelected(
        state.selected?.sectionId ?? null,
        isOwn(state.selected) ? (state.selected?.blockId ?? null) : null,
        clicked,
      )
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== adminOrigin || !isDesignModeMessage(event.data)) return
      const data = event.data
      if (data.type === 'theme-design:hover') overlay.setHover(data.sectionId)
      if (data.type === 'theme-design:play')
        playEntrance(document.getElementById(`shopify-section-${data.sectionId}`), data.animation)
      if (data.type === 'theme-design:mode')
        document.documentElement.setAttribute('data-theme', data.mode === 'dark' ? 'dark' : 'light')
      if (data.type === 'theme-design:refresh') ownCanvas.written(data)
      if (data.type === 'theme-design:text') ownCanvas.text(data)
      if (data.type === 'theme-design:section') void ownCanvas.section(data)
      // The own editor: the selection alone, and a reorder moved in place (`state` still names).
      if (data.type === 'theme-design:select' && own) {
        const next =
          data.sectionId === null ? null : { sectionId: data.sectionId, blockId: data.blockId }
        scrollToOwn(next)
        selected = next
        overlay.setSelected(next?.sectionId ?? null, next?.blockId ?? null, clicked)
      }
      if (data.type === 'theme-design:reorder' && own) reorderSections(document, data.order)
      if (data.type !== 'theme-design:state') return
      inspector = data.inspector !== false
      signatures = data.blocks
      overlay.setEnabled(inspector)
      queue = queue.then(() => apply(data)).catch(() => undefined)
    }
    /** The selection a click on `target` would act on (`clickIntent`). */
    const intentAt = (target: Element | null) =>
      clickIntent(clickTarget(target, signatures), selected, inspector)
    // First, before the page's own handlers (window, capture): a click on something not yet
    // selected only selects it, and nothing on the page sees it (Shopify's first click).
    const handleSelectClick = (event: MouseEvent) => {
      if (inOverlay(event.target) || isOpeningTab()) return
      const target = pointedElement(event)
      const hit = clickTarget(target, signatures)
      if (clickIntent(hit, selected, inspector) !== 'select' || !hit) return
      event.preventDefault()
      event.stopImmediatePropagation()
      clicked = target
      post({ type: 'theme-design:clicked', ...hit })
    }
    // Otherwise the click works as on the store; a link opens its page here with the preview kept.
    const handleClick = (event: MouseEvent) => {
      if (inOverlay(event.target)) return
      const target = event.target instanceof Element ? event.target : null
      const link = target?.closest<HTMLAnchorElement>('a[href]')
      if (!link || event.defaultPrevented) return
      event.preventDefault()
      const to = designFrameHref(link.href, window.location.href, token)
      if (to) window.location.assign(to)
    }
    const handleSubmit = (event: SubmitEvent) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null
      // Acting (Inspector off, or its section selected): a search (GET) form keeps the preview
      // on; anything else stays put.
      if (form && intentAt(form) === 'act' && form.method.toLowerCase() === 'get') {
        const to = designFrameHref(form.action || window.location.href, window.location.href, token)
        if (to) {
          for (const [name, value] of new URL(to).searchParams) {
            if (form.elements.namedItem(name)) continue
            const input = document.createElement('input')
            Object.assign(input, { type: 'hidden', name, value })
            form.append(input)
          }
          return
        }
      }
      event.preventDefault()
    }
    const handlePointer = (event: PointerEvent) => {
      if (!inspector) return
      const id = inOverlay(event.target) ? hovered : sectionIdAt(event.target)
      // Our own sections: the nested group or block under the pointer gets the outline.
      const over = !inOverlay(event.target)
      const el = over ? pointedElement(event) : hoveredEl
      const block = over ? nestedBlockAt(el) : hoveredBlock
      const own = el?.closest('[data-block-id]') ?? null
      if (id === hovered && own === hoveredEl) return
      hoveredBlock = block
      hoveredEl = own
      overlay.setHover(id, block, own)
      if (id === hovered) return
      hovered = id
      post({ type: 'theme-design:hovered', sectionId: id })
    }
    // Focus is in this frame once the page is clicked: the editor's shortcuts (Delete, undo,
    // duplicate …) go back to it, which replays them on its own document.
    const handleKey = (event: KeyboardEvent) => {
      const message = designKeyOf(event, {
        editable: isEditable(event.target),
        selection: (window.getSelection()?.toString() ?? '') !== '',
      })
      if (!message) return
      event.preventDefault()
      post(message)
    }
    const handleLeave = () => {
      if (hovered === null) return
      hovered = null
      hoveredBlock = null
      hoveredEl = null
      overlay.setHover(null)
      post({ type: 'theme-design:hovered', sectionId: null })
    }

    window.addEventListener('message', handleMessage)
    window.addEventListener('click', handleSelectClick, true)
    document.addEventListener('click', handleClick, true)
    document.addEventListener('submit', handleSubmit, true)
    document.addEventListener('pointerover', handlePointer, true)
    // Inside one stretched link the pointer passes from the picture to the name with no `over`.
    document.addEventListener('pointermove', handlePointer, true)
    document.addEventListener('keydown', handleKey, true)
    document.documentElement.addEventListener('pointerleave', handleLeave)
    post({
      type: 'theme-design:ready',
      path: designFramePage(window.location.pathname, window.location.search),
    })
    return () => {
      window.removeEventListener('message', handleMessage)
      window.removeEventListener('click', handleSelectClick, true)
      document.removeEventListener('click', handleClick, true)
      document.removeEventListener('submit', handleSubmit, true)
      document.removeEventListener('pointerover', handlePointer, true)
      document.removeEventListener('pointermove', handlePointer, true)
      document.removeEventListener('keydown', handleKey, true)
      document.documentElement.removeEventListener('pointerleave', handleLeave)
      reveal.stop()
      overlay.destroy()
      emptyPage?.destroy()
      document.body.classList.remove(...EMPTY_COLUMNS)
    }
  }, [adminOrigin, own, router])
  useEffect(() => {
    if (fetching) return
    settle.current?.()
    settle.current = null
  }, [fetching])

  // Render logic
  return null
}
