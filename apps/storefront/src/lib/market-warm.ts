import type { StoreMarketRoute } from '@commerce/db'
import type { PageVisit } from './recent-pages'

/**
 * Which pages of a store's markets the cache warmer keeps ready (`cache-warm.ts`), and how
 * gently. Measured on the live store (15 Dec 2026): a market's home page took 0.7 to 1.1 s of our
 * own server's time when its render was not cached, and 0.14 s when it was. A market's own domain
 * gets few visitors, so nearly every one of them was first in line after a store write had emptied
 * the caches. Pure: the markets, the visits, the clock and the fetch are passed in.
 */

/** Pages one pass loads at most, however many markets a store has. */
const MAX_MARKET_PAGES = 24
/** Recently viewed pages warmed on each market's own domain, besides its home page. */
const PAGES_PER_MARKET = 2

/** The least time between two passes over one store's markets, however often the store changes. */
const MARKET_GAP_MS = 5 * 60_000
/** A store's first pass after this process first sees it: past a deploy's own busy minute. */
export const MARKET_FIRST_MS = 60_000
/** With no write at all, renders expire after an hour (`CACHE_TTL_MS`): warm again just after. */
export const MARKET_REFRESH_MS = 61 * 60_000

/** A pass rests at least this long after each page... */
const MIN_REST_MS = 250
/** ...and as long as the page took, up to this, so it never takes more than half a core. */
const MAX_REST_MS = 5_000
/** While shoppers' renders run, the pass looks again this often... */
const BUSY_CHECK_MS = 1_000
/** ...and gives up after this many looks: the server has better things to do. */
const BUSY_CHECKS = 30

type Page = Pick<PageVisit, 'host' | 'proto' | 'path'>

const hostnameOf = (host: string) => host.split(':')[0]?.toLowerCase() ?? ''

/**
 * Each live market's home page (its own domain, or its subfolder on the store's main domain),
 * then the pages shoppers last opened on the markets' own domains. Empty for a store with one
 * market (its recently viewed pages are warmed already). A market with neither a live domain nor
 * a subfolder has no address to load. `visits` is most recent first.
 */
export function marketPagesToWarm(
  markets: readonly StoreMarketRoute[],
  visits: readonly PageVisit[],
): Page[] {
  const live = markets.filter((m) => m.enabled || m.isPrimary)
  const latest = visits[0]
  if (live.length < 2 || !latest) return []
  const own = new Set(live.flatMap((m) => (!m.isPrimary && m.hostname ? [m.hostname] : [])))
  const main = visits.find((v) => !own.has(hostnameOf(v.host)))
  const pages = new Map<string, Page>()
  const add = (p: Page) => pages.set(`${p.host}${p.path}`, p)
  for (const m of live) {
    if (!m.isPrimary && m.hostname) add({ host: m.hostname, proto: latest.proto, path: '/' })
    else if (main && (m.isPrimary || m.subfolder))
      add({ host: main.host, proto: main.proto, path: m.isPrimary ? '/' : `/${m.subfolder}` })
  }
  const perHost = new Map<string, number>()
  for (const v of visits) {
    const n = perHost.get(v.host) ?? 0
    if (v.path === '/' || n >= PAGES_PER_MARKET || !own.has(hostnameOf(v.host))) continue
    perHost.set(v.host, n + 1)
    add({ host: v.host, proto: v.proto, path: v.path })
  }
  return [...pages.values()].slice(0, MAX_MARKET_PAGES)
}

/** When a pass asked for now may start: after `delayMs`, and never within the gap of the last. */
export function marketPassAt(now: number, delayMs: number, lastAt: number | undefined): number {
  return Math.max(now + delayMs, (lastAt ?? Number.NEGATIVE_INFINITY) + MARKET_GAP_MS)
}

type PassDeps = {
  fetchPage: (page: Page) => Promise<void>
  /** The store changed again: what is left would be drawn twice. */
  changed: () => boolean
  /** A shopper's render is running or waiting. */
  busy: () => boolean
  rest: (ms: number) => Promise<void>
  now: () => number
}

/**
 * Loads the pages one after another, resting after each as long as it took, and only while no
 * shopper's render needs the server. Stops when the store changes. Returns how many it loaded.
 */
export async function warmMarketPages(pages: readonly Page[], deps: PassDeps): Promise<number> {
  let loaded = 0
  for (const page of pages) {
    for (let looks = 0; deps.busy(); looks++) {
      if (looks >= BUSY_CHECKS) return loaded
      await deps.rest(BUSY_CHECK_MS)
    }
    if (deps.changed()) return loaded
    const started = deps.now()
    await deps.fetchPage(page)
    loaded++
    await deps.rest(Math.min(Math.max(deps.now() - started, MIN_REST_MS), MAX_REST_MS))
  }
  return loaded
}
