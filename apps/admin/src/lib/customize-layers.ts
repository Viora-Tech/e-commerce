import type { TemplateSection } from '@commerce/core/theme'
import { useSyncExternalStore } from 'react'
import { sectionName } from './customize-insert'
import { CANVAS_ZOOM_VAR } from './customize-zoom'

/**
 * Layers panel helpers: the name filter behind its search icon, and the two-way hover link
 * between a Layers row and its block on the canvas (copied from the Webflow Navigator):
 * hovering a row outlines the block on the page, hovering the page highlights the row.
 *
 * The hover lives in one tiny store outside React, so a pointer moving over the page redraws
 * only the two rows it moves between, never the whole tree. Plain DOM logic, no JSX.
 */

type HoverSource = 'tree' | 'canvas'
type Hover = { id: string | null; from: HoverSource }

let hover: Hover = { id: null, from: 'tree' }
const listeners = new Set<() => void>()

/** Sets the hovered layer (a block id) and where the pointer is: on a row or on the page. */
export function setLayerHover(id: string | null, from: HoverSource): void {
  if (hover.id === id && hover.from === from) return
  hover = { id, from }
  for (const listener of listeners) listener()
}

/** Clears the hover only if it is still this block's (a row leaving after another took it). */
export function clearLayerHover(id: string): void {
  if (hover.id === id) setLayerHover(null, hover.from)
}

export function getLayerHover(): Hover {
  return hover
}

export function subscribeLayerHover(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** True while this block is hovered, on its row or on the page. */
export function useLayerHovered(id: string): boolean {
  return useSyncExternalStore(
    subscribeLayerHover,
    () => hover.id === id,
    () => false,
  )
}

const COMPONENT_ATTR = 'data-puck-component'

/** The block under the pointer on the canvas: the innermost Puck component holding it. */
export function layerIdAt(target: EventTarget | null): string | null {
  // The canvas is another document, so `instanceof Element` would fail there.
  const node = target as Node | null
  if (node?.nodeType !== 1) return null
  const el = (node as Element).closest(`[${COMPONENT_ATTR}]`)
  return el?.getAttribute(COMPONENT_ATTR) || null
}

/** Set on the canvas block whose Layers row is hovered. */
const HOVER_MARK = 'data-layer-hover'

/** The outline drawn on that block, the admin's accent at the same on-screen width at any zoom. */
export const LAYER_HOVER_CSS = `[${HOVER_MARK}]{outline:calc(0.125rem / var(${CANVAS_ZOOM_VAR}, 1)) solid var(--admin-accent, #4ea674) !important;outline-offset:calc(-0.125rem / var(${CANVAS_ZOOM_VAR}, 1)) !important}`

/**
 * Links the canvas document to the hover store: the page's pointer sets the hovered layer, and a
 * hovered row outlines its block. Puck draws its own outline for a block hovered on the page,
 * so the mark goes on only for a row hover. Returns the cleanup.
 */
export function installLayerHover(doc: Document): () => void {
  let marked: Element | null = null
  const paint = () => {
    const { id, from } = hover
    const next =
      from === 'tree' && id
        ? doc.querySelector(`[${COMPONENT_ATTR}="${id.replace(/["\\]/g, '\\$&')}"]`)
        : null
    if (next === marked) return
    marked?.removeAttribute(HOVER_MARK)
    next?.setAttribute(HOVER_MARK, '')
    marked = next
  }
  const handleOver = (e: Event) => setLayerHover(layerIdAt(e.target), 'canvas')
  const handleLeave = () => {
    if (hover.from === 'canvas') setLayerHover(null, 'canvas')
  }
  const root = doc.documentElement
  doc.addEventListener('mouseover', handleOver)
  root.addEventListener('mouseleave', handleLeave)
  const unsubscribe = subscribeLayerHover(paint)
  paint()
  return () => {
    doc.removeEventListener('mouseover', handleOver)
    root.removeEventListener('mouseleave', handleLeave)
    unsubscribe()
    marked?.removeAttribute(HOVER_MARK)
    handleLeave()
  }
}

/** A Puck slot holds an array of blocks, each `{ type, props: { id } }`. */
function isBlock(value: unknown): value is TemplateSection {
  if (!value || typeof value !== 'object') return false
  const block = value as { type?: unknown; props?: { id?: unknown } }
  return typeof block.type === 'string' && typeof block.props?.id === 'string'
}

/** The blocks nested in a section's slots, at any depth. */
function nestedBlocks(section: TemplateSection): TemplateSection[] {
  const found: TemplateSection[] = []
  for (const value of Object.values(section.props)) {
    if (!Array.isArray(value)) continue
    for (const item of value) {
      if (!isBlock(item)) continue
      found.push(item, ...nestedBlocks(item))
    }
  }
  return found
}

/**
 * Whether a section stays in the filtered Layers tree: its name, or the name of a block nested
 * in it, holds the search words (any case). An empty search keeps everything.
 */
export function layerMatches(
  section: TemplateSection,
  labelOf: (type: string) => string,
  query: string,
): boolean {
  const words = query.trim().toLowerCase()
  if (!words) return true
  return [section, ...nestedBlocks(section)].some((block) =>
    sectionName(block, labelOf(block.type)).toLowerCase().includes(words),
  )
}

/** Long enough for a parent row that just opened (its 0.18 s slide) to have its full height. */
const REVEAL_MS = 220

/**
 * Scrolls a Layers row into view once its parents have opened: only as far as needed, never the
 * editor around Layers. Returns the cancel for an effect's cleanup.
 */
export function revealRow(row: HTMLElement | null): () => void {
  const timer = setTimeout(() => {
    if (!row?.isConnected) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    row.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    })
  }, REVEAL_MS)
  return () => clearTimeout(timer)
}
