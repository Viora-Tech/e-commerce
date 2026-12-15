/**
 * Customize's canvas on our own theme, a template with no sections: instead of the footer sitting
 * under the header with nothing between, the page's main area shows an empty state saying so,
 * with an "Add section" button that opens the editor's Add popover for the template (Shopify's
 * empty page). Built like shadcn's Empty (header, icon tile, title, description, content) but
 * in the theme's own tokens (`border-line`, `text-muted`, the theme's `.btn--primary`), so it
 * sits right in a light or a dark theme. The words come from the editor (`theme-design:state`
 * `empty`, in its language). Only in the design-mode frame, never on the store. Browser only.
 */
type EmptyCopy = { title: string; hint: string; add: string }

/** Lucide `panels-top-left` (a page of sections) and `plus`, 24-unit view boxes. */
const SECTIONS_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="size-6"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>'
const PLUS_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="size-4"><path d="M12 5v14M5 12h14"/></svg>'

/** Class strings, kept whole so Tailwind finds them in this file. */
const CLASSES = {
  wrap: 'page-width flex flex-1 flex-col py-8',
  empty:
    'flex min-h-80 flex-1 flex-col items-center justify-center gap-6 rounded-xl border border-dashed border-line p-8 text-center text-ink',
  header: 'flex max-w-sm flex-col items-center gap-2',
  media:
    'mb-2 flex size-12 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--color-ink)_7%,transparent)] text-muted',
  title: 'm-0 font-body text-lg leading-snug font-medium tracking-tight',
  description: 'm-0 text-sm leading-relaxed text-muted',
  content: 'flex w-full max-w-sm flex-col items-center gap-4',
  button: 'btn btn--primary btn--small',
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  slot: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  node.className = className
  node.dataset.slot = slot
  return node
}

function build(doc: Document, copy: EmptyCopy, onAdd: (button: DOMRect) => void) {
  const wrap = el(doc, 'div', CLASSES.wrap, 'empty-page')
  wrap.setAttribute('data-theme-editor-empty', '')
  const empty = el(doc, 'div', CLASSES.empty, 'empty')
  const header = el(doc, 'div', CLASSES.header, 'empty-header')
  const media = el(doc, 'div', CLASSES.media, 'empty-icon')
  media.innerHTML = SECTIONS_ICON
  const title = el(doc, 'h2', CLASSES.title, 'empty-title')
  title.textContent = copy.title
  const description = el(doc, 'p', CLASSES.description, 'empty-description')
  description.textContent = copy.hint
  header.append(media, title, description)
  const content = el(doc, 'div', CLASSES.content, 'empty-content')
  const button = el(doc, 'button', CLASSES.button, 'empty-add')
  button.type = 'button'
  button.innerHTML = PLUS_ICON
  button.append(doc.createTextNode(copy.add))
  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onAdd(button.getBoundingClientRect())
  })
  content.append(button)
  empty.append(header, content)
  wrap.append(empty)
  return wrap
}

/** `onAdd` gets the button's box (the page's viewport pixels) to open the popover beside. */
export function createEmptyPage(doc: Document, onAdd: (button: DOMRect) => void) {
  let box: HTMLDivElement | null = null
  let main: HTMLElement | null = null
  let shown: string | null = null

  const remove = () => {
    box?.remove()
    box = null
    shown = null
    main?.classList.remove('flex', 'flex-col')
    main = null
  }

  return {
    /** The template is empty (`copy`) or not (null); shown only while the main area is empty. */
    show(copy: EmptyCopy | null) {
      const key = copy ? JSON.stringify(copy) : null
      // The same words while the box is still on the page: nothing to redraw.
      if (key && key === shown && box?.isConnected) return
      remove()
      const area = doc.getElementById('MainContent')
      if (!copy || !area) return
      const filled = [...area.children].some(
        (child) => (child as HTMLElement).getClientRects().length > 0,
      )
      if (filled) return
      // The main area already grows to the screen (sticky footer); the box fills it.
      main = area
      area.classList.add('flex', 'flex-col')
      box = build(doc, copy, onAdd)
      area.append(box)
      shown = key
    },
    destroy: remove,
  }
}
