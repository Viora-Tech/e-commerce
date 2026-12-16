/**
 * Where the theme editor's canvas finds a section or block on screen, and how it brings one into
 * view that the page keeps out of sight until a shopper opens it.
 */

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

/**
 * A block picked in Layers that sits in something closed (a menu button's panel, an accordion
 * row, the phone drawer): whatever holds it opens.
 */
export function revealFolded(el: HTMLElement | null): void {
  for (let up = el?.parentElement; up; up = up.parentElement) {
    if (up.tagName === 'DETAILS') (up as HTMLDetailsElement).open = true
    if (up.hasAttribute('data-bk-drawer')) (up as HTMLDialogElement).show?.()
  }
}

/** Brings the block just picked in Layers into view. */
export function revealBlock(el: HTMLElement | null): void {
  revealFolded(el)
  revealInRow(el)
}
