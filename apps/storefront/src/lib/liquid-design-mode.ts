/**
 * Shopify's theme editor events on a storefront page Customize frames with an imported theme's
 * scripts running (`?theme-design-mode=1`, `components/theme/liquid-design-mode.tsx`). The editor
 * sends the page's sections as it has them; this works out what changed and what Shopify would
 * fire for it, so the theme's own scripts (sliders, tabs, accordions) re-initialise the way they
 * do in Shopify's editor:
 *
 * - `shopify:section:unload` on a section before it is replaced or removed,
 * - `shopify:section:load` once its new HTML is in and its inline scripts ran,
 * - `shopify:section:reorder` on a section that moved,
 * - `shopify:section:select` / `:deselect`, `shopify:block:select` / `:deselect` as the editor's
 *   selection moves.
 *
 * One of our own sections on the page (`placement: null`) is only ordered here: the server draws it
 * and its edits come on their own (`own-design-canvas.ts`).
 *
 * All bubble and carry `detail.sectionId` (`section.id` in Liquid), and `blockId` for blocks.
 * The planning half is plain data; the DOM half only runs in the browser.
 */
import type {
  DesignBlockSignature,
  DesignModeSection,
  DesignModeSelection,
  DesignModeState,
} from '@commerce/core/theme-design-mode'

/** What the page was last told, per section: its placement as JSON. */
type KnownSections = ReadonlyMap<string, string>

type DesignPlan = {
  /** Sections to (re)render: new ones and ones whose settings or blocks changed. */
  render: DesignModeSection[]
  /** Sections no longer on the page. */
  remove: string[]
  /** The selection changed: deselect the old one, select the new one. */
  deselect: DesignModeSelection
  select: DesignModeSelection
  /** The page's sections as they will be known after this update. */
  known: Map<string, string>
}

const sameSelection = (a: DesignModeSelection, b: DesignModeSelection) =>
  a?.sectionId === b?.sectionId && a?.blockId === b?.blockId

/** One of our own sections: the server draws it, not the theme's Liquid. */
export const isNative = (s: DesignModeSection): boolean => s.placement === null

/**
 * The work one `state` message asks for. On the first one (`known` empty) every section renders:
 * the page loaded the saved theme, the editor may hold unsaved changes.
 */
export function planDesignUpdate(
  known: KnownSections,
  selected: DesignModeSelection,
  next: Pick<DesignModeState, 'zones' | 'selected'>,
): DesignPlan {
  const after = new Map<string, string>()
  const render: DesignModeSection[] = []
  for (const sections of Object.values(next.zones)) {
    for (const s of sections) {
      if (isNative(s)) continue
      const json = JSON.stringify(s.placement)
      after.set(s.id, json)
      if (known.get(s.id) !== json) render.push(s)
    }
  }
  const remove = [...known.keys()].filter((id) => !after.has(id))
  const changed = !sameSelection(selected, next.selected)
  return {
    render,
    remove,
    deselect: changed ? selected : null,
    select: changed ? next.selected : null,
    known: after,
  }
}

/** Shopify's wrapper id for a section (`render.ts` `sectionWrapper`). */
const sectionElementId = (sectionId: string) => `shopify-section-${sectionId}`

const WRAPPER_PREFIX = 'shopify-section-'

/** The section (and block) a click inside the page landed on, or null outside every section. */
export function clickTarget(
  target: Element | null,
  signatures?: Record<string, DesignBlockSignature[]> | undefined,
): { sectionId: string; blockId: string | null } | null {
  const section = target?.closest<HTMLElement>(`[id^="${WRAPPER_PREFIX}"]`)
  if (!section || !target) return null
  const sectionId = section.id.slice(WRAPPER_PREFIX.length)
  const block = target.closest<HTMLElement>('[data-block-id]')
  if (block && section.contains(block))
    return { sectionId, blockId: block.getAttribute('data-block-id') }
  // Our own theme: the block (list item) whose words, link or picture the click landed on.
  const own = signatures?.[sectionId]
  return { sectionId, blockId: own?.length ? signatureBlockAt(target, section, own) : null }
}

/** The parts of an element the block match reads (an `Element` in the page). */
export type MatchNode = {
  parentElement: MatchNode | null
  textContent: string | null
  tagName: string
  getAttribute: (name: string) => string | null
}

const squash = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

/** A link as compared: its path, without a trailing slash, query or host (the page may draw a
 *  saved `/collections/all` as an absolute link on the store's own domain). */
function linkKey(href: string): string {
  try {
    return new URL(href, 'https://x.invalid').pathname.replace(/\/+$/, '') || '/'
  } catch {
    return href
  }
}

/** A picture's file name without extension, found inside any CDN or image-optimiser url. */
function imageKey(src: string): string {
  let raw = src
  try {
    raw = decodeURIComponent(src)
  } catch {
    raw = src
  }
  const file = raw.split('?')[0]?.split('/').pop() ?? ''
  return file.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
}

/** The blocks one element names: by its own words, its link or its picture. */
function blocksNamedBy(node: MatchNode, blocks: DesignBlockSignature[], exact: boolean): string[] {
  const text = squash(node.textContent)
  const href = node.getAttribute('href')
  const src = node.tagName === 'IMG' ? (node.getAttribute('src') ?? '') : ''
  const hits = new Set<string>()
  for (const block of blocks) {
    const texts = block.texts.map(squash).filter((t) => t.length >= 2)
    const words = exact
      ? texts.includes(text)
      : texts.some((t) => t.length >= 3 && text.includes(t))
    // The home page link is on every logo and button: it names nothing.
    const link =
      href && linkKey(href) !== '/' ? block.links.some((l) => linkKey(l) === linkKey(href)) : false
    const picture = src
      ? block.images.some((i) => imageKey(i) !== '' && src.toLowerCase().includes(imageKey(i)))
      : false
    if (words || link || picture) hits.add(block.id)
  }
  return [...hits]
}

/**
 * Which block a click inside `section` landed on, from the innermost element out: the first
 * element that names exactly one block (by its exact words, its link or its picture, else by
 * holding one block's words) wins. An element naming several (the whole list) stops the search:
 * the click is on the section itself.
 */
export function signatureBlockAt(
  target: MatchNode,
  section: MatchNode,
  blocks: DesignBlockSignature[],
): string | null {
  for (let node: MatchNode | null = target; node && node !== section; node = node.parentElement) {
    const exact = blocksNamedBy(node, blocks, true)
    if (exact.length === 1) return exact[0] ?? null
    const held = blocksNamedBy(node, blocks, false)
    if (held.length === 1) return held[0] ?? null
    if (held.length > 1 || exact.length > 1) return null
  }
  return null
}

/**
 * What a click on the page does in Customize's canvas, Shopify's rule: the first click on
 * something only selects what owns it (its block, else its section) and opens its settings; once
 * that is selected, a click works as on the store (a link opens its page in the canvas, a carousel
 * arrow slides, a tab switches). Inspector off: every click works as on the store. A click outside
 * every section (an open drawer, a popup) works too.
 */
export function clickIntent(
  hit: { sectionId: string; blockId: string | null } | null,
  selected: DesignModeSelection,
  inspector: boolean,
): 'act' | 'select' {
  if (!inspector || !hit) return 'act'
  if (!selected || selected.sectionId !== hit.sectionId) return 'select'
  // A block is its own thing to select; the section's own parts follow the section.
  return (hit.blockId ?? null) === (selected.blockId ?? null) ? 'act' : 'select'
}

/** Fires one of Shopify's editor events on `el`, bubbling, as Shopify's editor does. */
function fire(el: Element, name: string, detail: Record<string, unknown>): void {
  el.dispatchEvent(new CustomEvent(`shopify:${name}`, { bubbles: true, detail }))
}

/** Script types a browser runs; anything else (JSON, templates, parked scripts) stays inert. */
const RUNNABLE = /^(|text\/javascript|application\/javascript|module)$/i

/**
 * Inline and new external scripts in freshly inserted section HTML, run once: markup put in with
 * `innerHTML` never runs its scripts, so each is replaced by a live copy with the page's nonce.
 * An external file the page already loaded is not loaded twice (Shopify does not either); the
 * theme's custom elements re-initialise when they are connected.
 */
function runSectionScripts(root: Element, nonce: string): void {
  const doc = root.ownerDocument
  for (const old of root.querySelectorAll('script')) {
    if (!RUNNABLE.test(old.type.trim())) continue
    if (old.src && [...doc.scripts].some((s) => s !== old && s.src === old.src)) continue
    const live = doc.createElement('script')
    for (const attr of old.attributes) live.setAttribute(attr.name, attr.value)
    if (nonce) live.nonce = nonce
    live.textContent = old.textContent
    old.replaceWith(live)
  }
}

/** The page's CSP nonce, read from a script that already ran with it. */
function pageNonce(doc: Document): string {
  for (const s of doc.scripts) if (s.nonce) return s.nonce
  return ''
}

/**
 * Puts a section's new HTML on the page: in place of its old wrapper (unload first), else after
 * the closest earlier section of its group that is on the page, else before the next one, else at
 * the end of the main content. Fires `section:load` once its scripts ran.
 */
export function placeSection(
  doc: Document,
  section: DesignModeSection,
  html: string,
  neighbours: readonly string[],
): void {
  const holder = doc.createElement('template')
  holder.innerHTML = html
  const fresh = holder.content.firstElementChild
  if (!fresh) return
  const old = doc.getElementById(sectionElementId(section.id))
  if (old) {
    fire(old, 'section:unload', { sectionId: section.id })
    old.replaceWith(fresh)
  } else {
    const at = neighbours.indexOf(section.id)
    const before = neighbours
      .slice(0, at)
      .reverse()
      .map((id) => doc.getElementById(sectionElementId(id)))
      .find(Boolean)
    const after = neighbours
      .slice(at + 1)
      .map((id) => doc.getElementById(sectionElementId(id)))
      .find(Boolean)
    if (before) before.after(fresh)
    else if (after) after.before(fresh)
    else doc.getElementById('MainContent')?.append(fresh)
  }
  runSectionScripts(fresh, pageNonce(doc))
  fire(fresh, 'section:load', { sectionId: section.id })
}

/**
 * Moves a group's sections into the editor's order, firing `section:reorder` on each one moved.
 * Elements between them that are no section of the order (one just hidden or removed) are passed over.
 */
export function reorderSections(doc: Document, order: readonly string[]): void {
  const els = order
    .map((id) => doc.getElementById(sectionElementId(id)))
    .filter((el): el is HTMLElement => el !== null)
  const known = new Set<Element>(els)
  const before = (el: Element) => {
    let at = el.previousElementSibling
    while (at && !known.has(at)) at = at.previousElementSibling
    return at
  }
  const moved = (el: Element) =>
    fire(el, 'section:reorder', { sectionId: el.id.slice(WRAPPER_PREFIX.length) })
  const [first, second] = els
  if (first && second && first.parentNode === second.parentNode && before(first)) {
    // Moved to the top (or just added there): it alone moves, not every section after it.
    els.find((el) => el.parentNode === first.parentNode && !before(el))?.before(first)
    moved(first)
  }
  for (const [i, el] of els.entries()) {
    const previous = els[i - 1]
    if (!previous || before(el) === previous || previous.parentNode !== el.parentNode) continue
    previous.after(el)
    moved(el)
  }
}

/**
 * After the page fetched itself again (one of our sections was added): React puts its own copy of a
 * theme section the editor had drawn beside that one, so only `kept`, the copy the theme's scripts
 * run on, stays.
 */
export function dropSecondCopies(doc: Document, kept: ReadonlyMap<string, Element>): void {
  for (const [id, el] of kept) {
    if (!el.isConnected) continue
    for (const other of doc.querySelectorAll(`[id="${CSS.escape(sectionElementId(id))}"]`))
      if (other !== el) other.remove()
  }
}

/** Removes a section the editor no longer has, after `section:unload`. */
export function removeSection(doc: Document, sectionId: string): void {
  const el = doc.getElementById(sectionElementId(sectionId))
  if (!el) return
  fire(el, 'section:unload', { sectionId })
  el.remove()
}

/** Fires the select or deselect events for one selection, scrolling a selected section into view. */
export function selectionEvents(doc: Document, sel: DesignModeSelection, on: boolean): void {
  if (!sel) return
  const section = doc.getElementById(sectionElementId(sel.sectionId))
  if (!section) return
  fire(section, on ? 'section:select' : 'section:deselect', {
    sectionId: sel.sectionId,
    load: false,
  })
  if (on) section.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  if (!sel.blockId) return
  const block = section.querySelector(`[data-block-id="${CSS.escape(sel.blockId)}"]`)
  if (block) {
    fire(block, on ? 'block:select' : 'block:deselect', {
      sectionId: sel.sectionId,
      blockId: sel.blockId,
      load: false,
    })
  }
}
