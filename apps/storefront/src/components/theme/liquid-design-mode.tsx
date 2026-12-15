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
import { useEffect } from 'react'
import { createEmptyPage } from '@/lib/liquid-design-empty'
import { designFrameHref } from '@/lib/liquid-design-links'
import {
  clickIntent,
  clickTarget,
  placeSection,
  planDesignUpdate,
  removeSection,
  reorderSections,
  selectionEvents,
} from '@/lib/liquid-design-mode'
import {
  boxOf,
  createDesignOverlay,
  inOverlay,
  nestedBlockAt,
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
  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const token = query.get(THEME_PREVIEW_PARAM)
    if (!token || window.parent === window) return
    // Our own theme mounts this on every preview page: only Customize's canvas frame turns it on.
    if (own && query.get(THEME_DESIGN_MODE_PARAM) !== '1') return
    let known = new Map<string, string>()
    let selected: DesignModeSelection = null
    let inspector = true
    /** Our own theme's blocks per section, for a click to select one (`clickTarget`). */
    let signatures: DesignModeState['blocks']
    let hovered: string | null = null
    let hoveredBlock: string | null = null
    let queue = Promise.resolve()
    const post = (message: object) => window.parent.postMessage(message, adminOrigin)
    const overlay = createDesignOverlay(
      document,
      (action: DesignAction, sectionId) => post({ type: 'theme-design:action', action, sectionId }),
      (sectionId, r) =>
        post({
          type: 'theme-design:add',
          sectionId,
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        }),
    )

    // Our own theme: edits reach the page section by section (`lib/own-design-canvas.ts`).
    const ownCanvas = own
      ? createOwnCanvas({ token, refresh: () => router.refresh(), timing: post })
      : null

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

    /** Our own theme: the marks follow the editor; the server draws the sections. */
    const mark = (state: DesignModeState) => {
      const next = state.selected?.sectionId ?? null
      if (next && next !== selected?.sectionId) {
        const el = document.getElementById(`shopify-section-${next}`)
        const box = boxOf(el)
        const view = document.documentElement.clientHeight
        if (box && (box.top < 0 || box.top > view))
          window.scrollBy({ top: box.top - 80, behavior: 'smooth' })
      }
      selected = state.selected
      const named = Object.values(state.zones).flat()
      ownCanvas?.sections(new Set(named.map((s) => s.id)))
      emptyPage?.show(state.empty ?? null)
      overlay.setSections(
        new Map(named.map((s) => [s.id, { name: s.name ?? '', locked: s.locked === true }])),
      )
      overlay.setSelected(next, state.selected?.blockId ?? null)
    }

    const apply = async (state: DesignModeState) => {
      if (own) return mark(state)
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
      selectionEvents(document, plan.deselect, false)
      selectionEvents(document, plan.select, true)
      known = next
      selected = state.selected
      overlay.setSections(
        new Map(
          Object.values(state.zones)
            .flat()
            .map((s) => [s.id, { name: s.name ?? '', locked: s.locked === true }]),
        ),
      )
      overlay.setSelected(state.selected?.sectionId ?? null)
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== adminOrigin || !isDesignModeMessage(event.data)) return
      const data = event.data
      if (data.type === 'theme-design:hover') overlay.setHover(data.sectionId)
      if (data.type === 'theme-design:play')
        playEntrance(document.getElementById(`shopify-section-${data.sectionId}`), data.animation)
      if (data.type === 'theme-design:refresh') ownCanvas?.written(data)
      if (data.type === 'theme-design:text') ownCanvas?.text(data)
      if (data.type === 'theme-design:section') void ownCanvas?.section(data)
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
      if (inOverlay(event.target)) return
      const target = event.target instanceof Element ? event.target : null
      const hit = clickTarget(target, signatures)
      if (clickIntent(hit, selected, inspector) !== 'select' || !hit) return
      event.preventDefault()
      event.stopImmediatePropagation()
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
      // Our own Blocks theme: the nested group or block under the pointer gets the outline.
      const block = own && !inOverlay(event.target) ? nestedBlockAt(event.target) : hoveredBlock
      if (id === hovered && block === hoveredBlock) return
      hoveredBlock = block
      overlay.setHover(id, block)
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
      overlay.setHover(null)
      post({ type: 'theme-design:hovered', sectionId: null })
    }

    window.addEventListener('message', handleMessage)
    window.addEventListener('click', handleSelectClick, true)
    document.addEventListener('click', handleClick, true)
    document.addEventListener('submit', handleSubmit, true)
    document.addEventListener('pointerover', handlePointer, true)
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
      document.removeEventListener('keydown', handleKey, true)
      document.documentElement.removeEventListener('pointerleave', handleLeave)
      overlay.destroy()
      emptyPage?.destroy()
    }
  }, [adminOrigin, own, router])

  // Render logic
  return null
}
