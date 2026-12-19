'use client'

import {
  cloneElement,
  createElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useState,
} from 'react'
import { readOnceSlot } from '@/lib/once-slots'
import { rerenderThemed } from '@/lib/themed-rerender'

type SentOnceProps = {
  tag: string
  /** Names the markup: a new one means it changed, and the server's HTML is marked with it. */
  digest: string
  attrs: Record<string, unknown>
  /** The markup itself: only on a request with no HTML render (a client navigation, an action). */
  children?: ReactNode
}

type Shown = { digest: string; attrs: Record<string, unknown>; children: ReactNode; html: string }

const MARK = 'data-once'

/** The server's markup by digest, as it arrived: for a page drawn again from the router's cache. */
const arrived = new Map<string, string>()

/** Set when the page came without its HTML (Next's empty error shell). */
let markupMissing = false

/**
 * The server's markup, read from the document before any script changes it. All of it in one
 * pass; again only for a part that streamed in later.
 */
function arrivedHtml(digest: string): string {
  if (!arrived.has(digest)) {
    for (const el of document.querySelectorAll(`[${MARK}]`)) {
      const name = el.getAttribute(MARK) ?? ''
      if (!arrived.has(name)) arrived.set(name, el.innerHTML)
    }
  }
  const html = arrived.get(digest)
  if (html === undefined) markupMissing = true
  return html ?? ''
}

function shownFrom({ digest, attrs, children }: Omit<SentOnceProps, 'tag'>): Shown {
  const html = children === undefined && typeof document !== 'undefined' ? arrivedHtml(digest) : ''
  return { digest, attrs, children, html }
}

/**
 * Fixed markup of a page, sent once (`lib/send-once.tsx`): the server writes it into the HTML, and
 * the browser keeps what is there instead of getting it again as page data. A later server render
 * replaces it only when its digest changed.
 */
export default function SentOnce({ tag, digest, attrs, children }: SentOnceProps) {
  // Hooks
  const [shown, setShown] = useState(() => shownFrom({ digest, attrs, children }))
  // The markup never reached this page: load it again, with the markup in the page data.
  useEffect(() => {
    if (markupMissing) rerenderThemed()
  }, [])

  // Early returns
  if (digest !== shown.digest) setShown(shownFrom({ digest, attrs, children }))
  if (typeof document === 'undefined' && children === undefined) {
    const element = readOnceSlot(digest)
    if (!element) return null
    return cloneElement(element as ReactElement<Record<string, unknown>>, { [MARK]: digest })
  }

  // Render logic
  if (shown.children !== undefined) return createElement(tag, shown.attrs, shown.children)

  return createElement(tag, {
    ...shown.attrs,
    [MARK]: shown.digest,
    suppressHydrationWarning: true,
    dangerouslySetInnerHTML: { __html: shown.html },
  })
}
