/**
 * The theme editor's canvas: brings the section or block picked in the editor into view. One that
 * was only just added is not on the page yet (the page fetches itself again first), so this waits
 * for it.
 */
import { boxOf } from './liquid-design-boxes'

/** How long a section just added may take to reach the page. */
const WAIT_MS = 30_000
/** Room kept above the section. */
const MARGIN = 80

type Scroller = {
  /** Scrolls to what `find` gives when it is off the screen, now or once it is drawn. */
  to: (find: () => HTMLElement | null, nested: boolean) => void
  stop: () => void
}

type Kind = { nested: boolean; added: boolean }

/**
 * `nested`: a block inside a section, scrolled to only when none of it shows. `added`: just drawn,
 * so also scrolled to when its end runs past the bottom.
 */
function bringIntoView(doc: Document, box: DOMRect, { nested, added }: Kind): void {
  const view = doc.documentElement.clientHeight
  const above = nested ? box.bottom < MARGIN : box.top < 0
  const below = box.top > view - MARGIN || (added && box.top > MARGIN && box.bottom > view)
  if (above || below) doc.defaultView?.scrollBy({ top: box.top - MARGIN, behavior: 'smooth' })
}

export function createReveal(doc: Document): Scroller {
  let observer: MutationObserver | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    observer?.disconnect()
    observer = null
    clearTimeout(timer)
  }
  return {
    to(find, nested) {
      stop()
      const drawn = () => {
        const box = boxOf(find())
        return box && box.height > 0 ? box : null
      }
      const box = drawn()
      if (box) {
        bringIntoView(doc, box, { nested, added: false })
        return
      }
      observer = new MutationObserver(() => {
        const late = drawn()
        if (!late) return
        stop()
        bringIntoView(doc, late, { nested, added: true })
      })
      observer.observe(doc.body, { childList: true, subtree: true })
      timer = setTimeout(stop, WAIT_MS)
    },
    stop,
  }
}
