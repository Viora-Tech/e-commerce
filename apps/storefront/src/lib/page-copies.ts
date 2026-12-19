import type { StoreVersions } from './cache-versions'

/**
 * Which version of each page this process last drew, so that right after a sale the copy from
 * before it can be shown while the new one is drawn (`STOCK_WINDOW_MS`, `cache-versions.ts`).
 *
 * The proxy decides once per request, before the page renders: a shared catalogue or content page
 * whose last copy is only behind on stock gets that copy's stamp in `EARLIER_STAMP_HEADER`
 * (`store-cache.ts` then reads the whole page from that version, never a mix of two) and is sent
 * `private, no-store`, so no CDN keeps it. Everything else reads the current version. Kept on
 * `globalThis`: the proxy, the pages and the warmer are separate bundles in one process.
 */

/** Pages remembered per store. An entry is a path and a stamp; the copies sit in the render cache. */
const MAX_PAGES = 500

const g = globalThis as unknown as {
  __storefrontRenderCache?: { versions: StoreVersions }
  __storefrontPageCopies?: Map<string, Map<string, string>>
}

const versions = () => g.__storefrontRenderCache?.versions

function pagesOf(storeId: string): Map<string, string> {
  g.__storefrontPageCopies ??= new Map()
  let pages = g.__storefrontPageCopies.get(storeId)
  if (!pages) {
    pages = new Map()
    g.__storefrontPageCopies.set(storeId, pages)
  }
  return pages
}

/** A page's name here: its host, its path with any market prefix, and its listing filters. */
export function pageKey(page: { host: string; path: string; listing?: string }): string {
  return `${page.host}${page.path}${page.listing ? `?${page.listing}` : ''}`
}

/** The store's current stamp once a page drawn under it is kept, else null. */
export function keptStamp(storeId: string): string | null {
  const v = versions()
  const stamp = v?.stamp(storeId) ?? null
  return stamp && !v?.needsBoundary(storeId) ? stamp : null
}

/** The page was drawn (or is being drawn, with no older copy to show) under `stamp`. */
export function notePageCopy(storeId: string, key: string, stamp: string): void {
  const pages = pagesOf(storeId)
  pages.delete(key)
  pages.set(key, stamp)
  if (pages.size <= MAX_PAGES) return
  const [oldest] = pages.keys()
  if (oldest !== undefined) pages.delete(oldest)
}

/** Whether a copy drawn under `stamp` may be shown now: no edit has come since. */
export function isServable(storeId: string, stamp: string): boolean {
  return versions()?.servable(storeId, stamp) ?? false
}

/** Whether the page's last copy is the current one. */
export function isPageCurrent(storeId: string, key: string): boolean {
  const stamp = keptStamp(storeId)
  return stamp !== null && pagesOf(storeId).get(key) === stamp
}

/** The stamp of the page's last copy when it is behind on stock only and still may be shown. */
export function earlierCopy(storeId: string, key: string): string | null {
  const v = versions()
  const stamp = g.__storefrontPageCopies?.get(storeId)?.get(key)
  if (!v || !stamp || stamp === v.stamp(storeId)) return null
  return v.servable(storeId, stamp) ? stamp : null
}

type CopyRequest = {
  method: string
  /** A shared page (`edge-cache.ts` isSharedPage): never the cart, checkout or the account. */
  sharedPage: boolean
  /** A theme preview, the editor's canvas, the password page, a form result, a referral landing. */
  personal: boolean
  signedIn: boolean
  /** The market came from the shopper's saved choice, which the page's address does not show. */
  savedMarket: boolean
  /** `?section_id=` / `?sections=`: a theme's script asking for a piece of the page now. */
  sectionRendering: boolean
  /** Drawn by the Hono service, another process with versions of its own. */
  otherService: boolean
}

/** Whether a request may be answered with a copy from before the last sale at all. */
export function mayShowEarlierCopy(r: CopyRequest): boolean {
  return (
    (r.method === 'GET' || r.method === 'HEAD') &&
    r.sharedPage &&
    !r.personal &&
    !r.signedIn &&
    !r.savedMarket &&
    !r.sectionRendering &&
    !r.otherService
  )
}
