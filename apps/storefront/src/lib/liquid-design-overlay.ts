/**
 * The theme editor's marks over the store page in Customize's canvas (Figma 1228:10743 hover,
 * 1229:163 section selected), drawn by the page itself because the admin cannot reach into a frame
 * on another origin:
 *
 * - hover: a thin outline round the section under the pointer (or the Layers row hovered in the
 *   editor) with its name in a tab at the top left;
 * - selection: the same outline and tab, plus a toolbar under the section with Ask for changes,
 *   Duplicate, Hide and Remove, which the editor carries out;
 * - a thin line with a round + in the middle on a section's top or bottom edge, only while the
 *   pointer is near that edge; the + opens the editor's Add popover for that spot (Figma frame 52).
 *
 * Everything sits in one fixed layer above the page that takes no clicks except the toolbar's.
 * Styles are set on the elements (the theme's page has no Tailwind); sizes in rem. Browser only.
 */
import { DESIGN_ACTIONS, type DesignAction } from '@commerce/core/theme-design-mode'
import { themeDesignContent as copy } from '@/data/theme-design'

/**
 * The outline and name tab: neutral-900 with a 1px white ring (Figma frame 14), so they show on a
 * light or a dark section.
 */
const OUTLINE = '#171717'
const RING = '#fff'
const WRAPPER_PREFIX = 'shopify-section-'

type SectionInfo = { name: string; locked: boolean }

export type DesignOverlay = {
  /** The names and one-per-page flags the editor sent, by Shopify section id. */
  setSections: (sections: ReadonlyMap<string, SectionInfo>) => void
  /** `blockId`: a Blocks theme group or block inside the section, outlined instead of it. */
  setHover: (sectionId: string | null, blockId?: string | null, near?: Element | null) => void
  setSelected: (sectionId: string | null, blockId?: string | null, near?: Element | null) => void
  /** Inspector off: nothing is drawn. */
  setEnabled: (on: boolean) => void
  destroy: () => void
}

/** Lucide's sparkles, copy, eye-off and trash-2 glyphs, 16 px. */
const ICONS: Record<DesignAction, string> = {
  ask: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  duplicate:
    '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  hide: '<path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13 13 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.39-1.61"/><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="m2 2 20 20"/>',
  remove:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
}

function styled<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  css: Partial<CSSStyleDeclaration>,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag)
  Object.assign(el.style, css)
  return el
}

function box(doc: Document, width: string): { frame: HTMLDivElement; tab: HTMLDivElement } {
  const frame = styled(doc, 'div', {
    position: 'fixed',
    display: 'none',
    boxSizing: 'border-box',
    border: `${width} solid ${OUTLINE}`,
    boxShadow: `inset 0 0 0 1px ${RING}`,
    pointerEvents: 'none',
  })
  const tab = styled(doc, 'div', {
    position: 'absolute',
    left: '-0.125rem',
    top: '-1.375rem',
    height: '1.375rem',
    padding: '0 0.5rem',
    background: OUTLINE,
    boxShadow: `0 0 0 1px ${RING}`,
    color: '#fff',
    font: '500 0.75rem/1.375rem system-ui, -apple-system, sans-serif',
    whiteSpace: 'nowrap',
    borderRadius: '0.25rem 0.25rem 0 0',
  })
  frame.append(tab)
  return { frame, tab }
}

function toolbar(doc: Document, onAction: (a: DesignAction) => void) {
  const bar = styled(doc, 'div', {
    position: 'fixed',
    display: 'none',
    gap: '0.25rem',
    padding: '0.25rem',
    background: '#1f1f1f',
    border: '0.0625rem solid rgba(255,255,255,0.12)',
    borderRadius: '0.625rem',
    boxShadow: '0 0.5rem 1.5rem rgba(0,0,0,0.35)',
    pointerEvents: 'auto',
  })
  const buttons = new Map<DesignAction, HTMLButtonElement>()
  // "Ask for changes" first with its words, then the icon buttons (same order as the admin's
  // drawn canvas, apps/admin block-toolbar-bar.tsx).
  for (const action of DESIGN_ACTIONS) {
    const ask = action === 'ask'
    const b = styled(doc, 'button', {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '0.375rem',
      width: ask ? 'auto' : '2rem',
      padding: ask ? '0 0.625rem' : '0',
      font: '500 0.8125rem/1 system-ui, -apple-system, sans-serif',
      marginRight: ask ? '0.25rem' : '0',
      height: '2rem',
      border: '0',
      borderRadius: '0.5rem',
      background: 'transparent',
      color: action === 'remove' ? '#f87171' : '#f5f5f5',
      cursor: 'pointer',
    })
    b.type = 'button'
    b.title = copy[action]
    b.setAttribute('aria-label', copy[action])
    b.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[action]}</svg>`
    if (ask) b.append(doc.createTextNode(copy.ask))
    b.addEventListener('mouseenter', () => {
      b.style.background = 'rgba(255,255,255,0.1)'
    })
    b.addEventListener('mouseleave', () => {
      b.style.background = 'transparent'
    })
    b.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onAction(action)
    })
    buttons.set(action, b)
    bar.append(b)
  }
  return { bar, buttons }
}

/** A section edge the pointer is near: the + there adds before (`top`) or after the section. */
export type InsertEdge = { id: string; side: 'top' | 'bottom' }

/** How close (in rem) the pointer must be to an edge for the line to show. */
const BAND_REM = 0.75
/** The space between a picked section and its toolbar: room for the round + on the edge. */
const TOOLBAR_GAP = 18

/** The edge of a section's box within `band` pixels of `y`, the closer one when both are. */
export function edgeAt(
  id: string,
  rect: Pick<DOMRect, 'top' | 'bottom'>,
  y: number,
  band: number,
): InsertEdge | null {
  const top = Math.abs(y - rect.top)
  const bottom = Math.abs(rect.bottom - y)
  if (Math.min(top, bottom) > band) return null
  return { id, side: top < bottom ? 'top' : 'bottom' }
}

/** The line on an edge and its round + (Figma frame 52), in the outline's dark colour. */
function insertLine(doc: Document, onClick: (button: HTMLButtonElement) => void) {
  const line = styled(doc, 'div', {
    position: 'fixed',
    display: 'none',
    height: '0.125rem',
    background: OUTLINE,
    boxShadow: `0 0 0 1px ${RING}`,
    transform: 'translateY(-50%)',
    pointerEvents: 'none',
  })
  const button = styled(doc, 'button', {
    position: 'absolute',
    left: '50%',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '1.625rem',
    height: '1.625rem',
    minWidth: '0',
    minHeight: '0',
    padding: '0',
    margin: '0',
    border: '0',
    borderRadius: '100rem',
    background: OUTLINE,
    color: '#fff',
    boxShadow: `0 0 0 1px ${RING}, 0 0.25rem 0.75rem rgba(0,0,0,0.25)`,
    cursor: 'pointer',
    pointerEvents: 'auto',
  })
  button.type = 'button'
  button.title = copy.addSection
  button.setAttribute('aria-label', copy.addSection)
  button.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`
  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onClick(button)
  })
  line.append(button)
  return { line, button }
}

const sectionEl = (doc: Document, id: string | null) =>
  id ? doc.getElementById(`${WRAPPER_PREFIX}${id}`) : null

/** Where a Blocks theme section's nested groups and blocks live (`data-bk-root`). */
const NESTED_ROOT = '[data-bk-root]'

/**
 * What an outline goes round: a nested group or block of a Blocks theme section when one is
 * picked and on the page, else the section. A grid draws its one card tree for every product, so
 * the same block is there many times: `near` (what was pointed at or clicked) says which one.
 */
export function outlineTarget(
  doc: Document,
  sectionId: string | null,
  blockId: string | null,
  near: Element | null = null,
): HTMLElement | null {
  const section = sectionEl(doc, sectionId)
  if (!section || !blockId || blockId === sectionId) return section
  const name = `[data-block-id="${CSS.escape(blockId)}"]`
  const own = near?.isConnected ? near.closest<HTMLElement>(name) : null
  if (own && section.contains(own)) return own
  return section.querySelector<HTMLElement>(`${NESTED_ROOT} ${name}`) ?? section
}

const holds = (el: Element, x: number, y: number) =>
  [...el.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)

/**
 * The element whose own box is under the pointer. A product card's name is a link stretched over
 * the whole card (its `::after`), so every point of the card reports that link: where the link's
 * words are not under the pointer, the picture, price or group beneath is meant.
 */
export function pointedElement(event: MouseEvent): Element | null {
  const target = event.target instanceof Element ? event.target : null
  const { clientX: x, clientY: y } = event
  if (target?.tagName !== 'A' || holds(target, x, y)) return target
  const under = target.ownerDocument.elementsFromPoint?.(x, y) ?? []
  return under.find((el) => el !== target && holds(el, x, y)) ?? target
}

/** A block picked in Layers that a marquee's cut-off row hides: the row scrolls it to the middle. */
export function revealInRow(el: HTMLElement | null): void {
  const row = el?.closest<HTMLElement>('[data-kit-row]')
  const box = boxOf(el)
  if (!row || !box || el === row) return
  const view = row.getBoundingClientRect()
  if (box.left >= view.left && box.right <= view.right) return
  const left = box.left + box.width / 2 - (view.left + view.width / 2)
  row.scrollBy({ left, behavior: 'smooth' })
}

/** The nested group or block of a Blocks theme section under the pointer, by its id. */
export function nestedBlockAt(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target : null
  const root = el?.closest(NESTED_ROOT)
  const block = el?.closest<HTMLElement>('[data-block-id]')
  if (!root || !block || block === root || !root.contains(block)) return null
  return block.dataset.blockId ?? null
}

/**
 * A section's box on screen. Our own themes' wrappers are `display: contents` (no box of their
 * own, so the page lays out as on the store): their box is their children's together.
 */
export function boxOf(el: Element | null | undefined): DOMRect | null {
  if (!el) return null
  const view = el.ownerDocument.defaultView
  if (view?.getComputedStyle(el).display !== 'contents') return el.getBoundingClientRect()
  const boxes = [...el.children]
    .map((child) => boxOf(child))
    .filter((r): r is DOMRect => r !== null && r.height > 0)
  if (!boxes.length) return null
  const left = Math.min(...boxes.map((r) => r.left))
  const top = Math.min(...boxes.map((r) => r.top))
  const right = Math.max(...boxes.map((r) => r.right))
  const bottom = Math.max(...boxes.map((r) => r.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}

/**
 * The elements whose size is `el`'s on-screen size: itself, or its children's boxes when it has
 * none of its own (`display: contents`), as `boxOf` measures it.
 */
export function boxElements(el: Element | null | undefined): Element[] {
  if (!el) return []
  const view = el.ownerDocument.defaultView
  if (view?.getComputedStyle(el).display !== 'contents') return [el]
  return [...el.children].flatMap((child) => boxElements(child))
}

/** Puts an outline on a section's on-screen box; false when it is not on the page. */
function place(frame: HTMLElement, el: HTMLElement | null): DOMRect | null {
  const rect = boxOf(el)
  if (!rect || rect.height === 0) {
    frame.style.display = 'none'
    return null
  }
  Object.assign(frame.style, {
    display: 'block',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  })
  return rect
}

/** Draws the editor's hover and selection marks on `doc`; `onAction` gets the toolbar's clicks. */
export function createDesignOverlay(
  doc: Document,
  onAction: (action: DesignAction, sectionId: string) => void,
  onAdd: (edge: InsertEdge, button: DOMRect) => void = () => undefined,
): DesignOverlay {
  const root = styled(doc, 'div', {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483646',
    pointerEvents: 'none',
  })
  root.setAttribute('data-theme-editor-overlay', '')
  const hover = box(doc, '0.0625rem')
  const selected = box(doc, '0.125rem')
  let sections: ReadonlyMap<string, SectionInfo> = new Map()
  let hoverId: string | null = null
  let hoverBlock: string | null = null
  let hoverNear: Element | null = null
  let selectedId: string | null = null
  let selectedBlock: string | null = null
  let selectedNear: Element | null = null
  let enabled = true
  let frameReq = 0
  // A picked nested block is what the toolbar acts on (the editor finds it at any depth).
  const tools = toolbar(doc, (action) => {
    const target = selectedBlock ?? selectedId
    if (target) onAction(action, target)
  })
  /** The edge the pointer is near, where the line shows; null away from every edge. */
  let edge: InsertEdge | null = null
  const insert = insertLine(doc, (el) => {
    if (!edge) return
    onAdd(edge, el.getBoundingClientRect())
    setEdge(null)
  })
  root.append(hover.frame, selected.frame, insert.line, tools.bar)
  doc.body.append(root)

  const name = (id: string) => sections.get(id)?.name || copy.section

  // A section can change size while the page keeps its own (a short page whose main part fills the
  // rest, a header whose menu moves to its own row), so the outlined boxes are watched too.
  let watched: Element[] = []
  const watch = (next: Element[]) => {
    if (next.length === watched.length && next.every((el, i) => el === watched[i])) return
    for (const el of watched) if (!next.includes(el)) resize.unobserve(el)
    for (const el of next) if (!watched.includes(el)) resize.observe(el)
    watched = next
  }

  const draw = () => {
    frameReq = 0
    const sameAsSelected = hoverId === selectedId && hoverBlock === selectedBlock
    const showHover = enabled && hoverId !== null && !sameAsSelected
    place(hover.frame, showHover ? outlineTarget(doc, hoverId, hoverBlock, hoverNear) : null)
    const rect = place(
      selected.frame,
      enabled ? outlineTarget(doc, selectedId, selectedBlock, selectedNear) : null,
    )
    watch([
      ...new Set(
        enabled
          ? [
              ...boxElements(outlineTarget(doc, selectedId, selectedBlock, selectedNear)),
              ...boxElements(sectionEl(doc, hoverId)),
            ]
          : [],
      ),
    ])
    if (!rect) {
      tools.bar.style.display = 'none'
    } else {
      const view = doc.documentElement.clientHeight
      const barHeight = tools.bar.offsetHeight || 42
      // Under the section, kept on screen while the section runs past the bottom.
      const top = Math.max(rect.top + 8, Math.min(rect.bottom + TOOLBAR_GAP, view - barHeight - 8))
      const locked =
        !selectedBlock && selectedId ? (sections.get(selectedId)?.locked ?? false) : false
      for (const action of ['duplicate', 'remove'] as const) {
        const b = tools.buttons.get(action)
        if (b) b.style.display = locked ? 'none' : 'flex'
      }
      Object.assign(tools.bar.style, { display: 'flex', top: `${top}px` })
      const width = tools.bar.offsetWidth
      tools.bar.style.left = `${Math.max(8, rect.left + rect.width / 2 - width / 2)}px`
    }
    // The line crosses the whole section on the edge the pointer is near.
    const edgeBox = enabled && edge ? boxOf(sectionEl(doc, edge.id)) : null
    if (!edge || !edgeBox || edgeBox.height === 0) {
      insert.line.style.display = 'none'
    } else {
      const y = edge.side === 'top' ? edgeBox.top : edgeBox.bottom
      // Half the + stays on screen at the very top or bottom of the page.
      const at = Math.min(Math.max(y, 14), doc.documentElement.clientHeight - 14)
      Object.assign(insert.line.style, {
        display: 'block',
        top: `${at}px`,
        left: `${edgeBox.left}px`,
        width: `${edgeBox.width}px`,
      })
    }
    // The tab sits inside the outline when the section starts at the top of the screen.
    for (const [b, r] of [
      [hover, hover.frame.getBoundingClientRect()],
      [selected, rect],
    ] as const) {
      if (r) b.tab.style.top = r.top < 22 ? '0' : '-1.375rem'
    }
    if (hoverId) hover.tab.textContent = name(hoverId)
    if (selectedId) selected.tab.textContent = name(selectedId)
    // The tab names the section: kept off a nested block's outline, which it would mislabel.
    hover.tab.style.visibility = hoverBlock ? 'hidden' : 'visible'
    selected.tab.style.visibility = selectedBlock ? 'hidden' : 'visible'
  }
  const schedule = () => {
    if (!frameReq) frameReq = requestAnimationFrame(draw)
  }
  function setEdge(next: InsertEdge | null) {
    if (next?.id === edge?.id && next?.side === edge?.side) return
    edge = next
    schedule()
  }
  const band =
    BAND_REM *
    (Number.parseFloat(doc.defaultView?.getComputedStyle(doc.documentElement).fontSize ?? '') || 16)
  const handleMove = (e: PointerEvent) => {
    // On the + itself: it stays. On the toolbar: no line under it.
    if (e.target instanceof Node && insert.button.contains(e.target)) return
    const id = enabled && !inOverlay(e.target) ? sectionIdAt(e.target) : null
    const box = id ? boxOf(sectionEl(doc, id)) : null
    setEdge(id && box ? edgeAt(id, box, e.clientY, band) : null)
  }
  const handleLeave = () => setEdge(null)
  doc.addEventListener('pointermove', handleMove, { capture: true, passive: true })
  doc.documentElement.addEventListener('pointerleave', handleLeave)
  // Sections grow as images load and move as the page scrolls: redraw on both.
  const resize = new ResizeObserver(schedule)
  resize.observe(doc.body)
  const view = doc.defaultView
  view?.addEventListener('scroll', schedule, { capture: true, passive: true })
  view?.addEventListener('resize', schedule)

  return {
    setSections(next) {
      sections = next
      schedule()
    },
    setHover(id, blockId = null, near = null) {
      hoverId = id
      hoverBlock = id ? blockId : null
      hoverNear = near
      schedule()
    },
    setSelected(id, blockId = null, near = null) {
      const block = id ? blockId : null
      if (block && block !== selectedBlock) revealInRow(outlineTarget(doc, id, block, near))
      selectedId = id
      selectedBlock = block
      selectedNear = near
      schedule()
    },
    setEnabled(on) {
      enabled = on
      schedule()
    },
    destroy() {
      resize.disconnect()
      doc.removeEventListener('pointermove', handleMove, { capture: true })
      doc.documentElement.removeEventListener('pointerleave', handleLeave)
      view?.removeEventListener('scroll', schedule, { capture: true })
      view?.removeEventListener('resize', schedule)
      if (frameReq) cancelAnimationFrame(frameReq)
      root.remove()
    },
  }
}

/** The section wrapper under an element, by Shopify section id. */
export function sectionIdAt(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target : null
  const section = el?.closest<HTMLElement>(`[id^="${WRAPPER_PREFIX}"]`)
  return section ? section.id.slice(WRAPPER_PREFIX.length) : null
}

/** True for a click inside the overlay's own toolbar. */
export function inOverlay(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-theme-editor-overlay]') !== null
}
