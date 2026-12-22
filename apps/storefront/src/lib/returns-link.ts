import { parseReturnPolicy } from '@commerce/core/returns'

/**
 * Whether the store's "Return or claim" links show (footer help card, emails): returns are on
 * online and "Show Return or claim in emails and the footer" (`showLink`) is not off.
 */
export function returnsLinkShown(raw: unknown): boolean {
  const policy = parseReturnPolicy(raw)
  return policy.enabled && policy.showLink !== false
}

/** A link to the "Return or claim" page (`/returns`, with or without a query). */
export function isReturnsHref(href: string): boolean {
  return /^\/returns(?:[/?#]|$)/.test(href.trim())
}
