/** SOURCE OF TRUTH: WhatsApp preview bubble parts — WHAT: splits a WhatsApp message into text and links, each link with a short label (host and path, no signed token) / WHY: the "Send payment link" preview printed the whole signed pay link, a long token, in the message (owner, 29 Nov 2026) */

export type BubblePart =
  | { kind: 'text'; text: string }
  | { kind: 'link'; href: string; label: string }

/** Longest link label before it is cut with an ellipsis. */
const LABEL_MAX = 40

const URL_RE = /https?:\/\/[^\s]+/g

/** `https://shop.in/checkout/thank-you/D97?t=abc` reads `shop.in/checkout/thank-you/D97…`. */
export function shortLinkLabel(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return href.length > LABEL_MAX ? `${href.slice(0, LABEL_MAX)}…` : href
  }
  const path = url.pathname === '/' ? '' : url.pathname
  const base = `${url.host}${path}`
  const cut = base.length > LABEL_MAX
  const label = cut ? base.slice(0, LABEL_MAX) : base
  return cut || url.search || url.hash ? `${label}…` : label
}

/** The message as text runs and links, in order; a full stop or comma after a link stays text. */
export function bubbleParts(text: string): BubblePart[] {
  const parts: BubblePart[] = []
  let at = 0
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0
    const href = match[0].replace(/[.,;:!?)]+$/, '')
    if (start > at) parts.push({ kind: 'text', text: text.slice(at, start) })
    parts.push({ kind: 'link', href, label: shortLinkLabel(href) })
    at = start + href.length
  }
  if (at < text.length) parts.push({ kind: 'text', text: text.slice(at) })
  return parts
}
