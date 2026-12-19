/**
 * The pages each store's shoppers viewed lately, for the cache warmer (`cache-warm.ts`):
 * `proxy.ts` notes every page view here. Kept on `globalThis`, because the proxy and the pages
 * are separate bundles in one process.
 */

/** Pages warmed per store after an edit, most recent first. */
const MAX_PAGES = 8
/** ...and after a sale, while their older copies may still be shown (`STOCK_WINDOW_MS`). */
const MAX_PAGES_AFTER_SALE = 24
/** Pages kept per host, so a busy main domain never pushes out a market's own domain. */
const MAX_PAGES_PER_HOST = MAX_PAGES_AFTER_SALE
/** Pages kept per store in all (the host comes from the request, so it is bounded too). */
const MAX_PAGES_KEPT = 96
/** A page not viewed for this long is not warmed. */
const STALE_MS = 24 * 60 * 60_000

/** Marks the warmer's own requests, so they are not noted as views. */
export const WARM_USER_AGENT = 'storefront-cache-warm'

export type PageVisit = { host: string; proto: string | null; path: string; at: number }

const g = globalThis as unknown as { __storefrontVisits?: Map<string, Map<string, PageVisit>> }

function visits(): Map<string, Map<string, PageVisit>> {
  g.__storefrontVisits ??= new Map()
  return g.__storefrontVisits
}

/** Remembers a page view (path only; the query string is the shopper's). */
export function noteVisit(storeId: string, visit: Omit<PageVisit, 'at'>, now = Date.now()): void {
  const all = visits()
  let pages = all.get(storeId)
  if (!pages) {
    pages = new Map()
    all.set(storeId, pages)
  }
  const key = `${visit.host}${visit.path}`
  pages.delete(key)
  pages.set(key, { ...visit, at: now })
  // Oldest first in the map: the first of this host's pages is the one to drop.
  const onHost = [...pages].filter(([, v]) => v.host === visit.host)
  for (const [oldest] of onHost.slice(0, Math.max(0, onHost.length - MAX_PAGES_PER_HOST))) {
    pages.delete(oldest)
  }
  for (const oldest of pages.keys()) {
    if (pages.size <= MAX_PAGES_KEPT) break
    pages.delete(oldest)
  }
}

/** Every page viewed in the last day on any of the store's hosts, most recent first. */
export function recentVisits(storeId: string, now = Date.now()): PageVisit[] {
  const pages = [...(visits().get(storeId)?.values() ?? [])]
  return pages.filter((v) => now - v.at < STALE_MS).reverse()
}

/** The pages worth warming for a store after an edit, most recent first. */
export function pagesToWarm(storeId: string, now = Date.now()): PageVisit[] {
  return recentVisits(storeId, now).slice(0, MAX_PAGES)
}

/** The pages worth drawing again after a sale, most recent first. */
export function pagesToWarmAfterSale(storeId: string, now = Date.now()): PageVisit[] {
  return recentVisits(storeId, now).slice(0, MAX_PAGES_AFTER_SALE)
}
