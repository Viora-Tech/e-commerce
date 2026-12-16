import 'server-only'
import { request } from 'node:http'
import { storeMarkets } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { db } from './db'
import {
  MARKET_FIRST_MS,
  MARKET_REFRESH_MS,
  marketPagesToWarm,
  marketPassAt,
  warmMarketPages,
} from './market-warm'
import { type PageVisit, pagesToWarm, recentVisits, WARM_USER_AGENT } from './recent-pages'
import { renderQueueStats } from './render-gate'

/**
 * Re-renders a store's recently viewed pages right after the store changes, so the next shopper
 * (and the merchant checking their edit) gets a cached page instead of paying for the render.
 *
 * `proxy.ts` notes page views (`recent-pages.ts`); the render cache's listener (`store-cache.ts`)
 * calls `scheduleWarm` when a store's data changes. Warming waits until the store has been quiet
 * for a few seconds (an import writes for minutes; nothing is warmed until it stops), then
 * fetches each page once, one at a time, from this same server, as a visitor without cookies.
 *
 * Then, for a store with several markets, the home page of each (`market-warm.ts`), slowly and at
 * most every few minutes: their domains get too few visitors to keep their own pages ready.
 */

/** Quiet time after the last change before warming starts. */
export const WARM_QUIET_MS = 3_000
/** One page fetch never holds the warmer longer than this. */
const FETCH_TIMEOUT_MS = 20_000

type WarmState = { timers: Map<string, ReturnType<typeof setTimeout>>; running: Set<string> }

type MarketState = {
  /** The next pass per store, and when it is due. */
  next: Map<string, { timer: ReturnType<typeof setTimeout>; at: number }>
  /** When each store's last pass started. */
  last: Map<string, number>
  /** One pass at a time in this process: the next one starts when this settles. */
  queue: Promise<void>
}

const g = globalThis as unknown as {
  __storefrontWarm?: WarmState
  __storefrontMarketWarm?: MarketState
  __storefrontWarmReady?: (storeId: string) => Promise<void>
}

/**
 * What must be known before a warm render can be kept (`store-cache.ts`, the store's next
 * scheduled change): without it the first page a warm loads is drawn and thrown away.
 */
export function beforeWarm(ready: (storeId: string) => Promise<void>): void {
  g.__storefrontWarmReady = ready
}

const ready = async (storeId: string) => g.__storefrontWarmReady?.(storeId)

function state(): WarmState {
  g.__storefrontWarm ??= { timers: new Map(), running: new Set() }
  return g.__storefrontWarm
}

/**
 * Warms the store's pages once it has been quiet for `delayMs`. A later change pushes the start
 * back, unless `restart` is false (a warm already due by then is enough).
 */
export function scheduleWarm(storeId: string, delayMs = WARM_QUIET_MS, restart = true): void {
  const s = state()
  const pending = s.timers.get(storeId)
  if (pending && !restart) return
  if (pending) clearTimeout(pending)
  const timer = setTimeout(() => {
    s.timers.delete(storeId)
    void warm(storeId)
  }, delayMs)
  timer.unref?.()
  s.timers.set(storeId, timer)
}

async function warm(storeId: string): Promise<void> {
  const s = state()
  // A warm already running finishes first; the next one starts after it.
  if (s.running.has(storeId)) return scheduleWarm(storeId)
  s.running.add(storeId)
  try {
    const pages = pagesToWarm(storeId)
    if (pages.length > 0) await ready(storeId)
    for (const page of pages) await fetchPage(page)
  } finally {
    s.running.delete(storeId)
  }
  scheduleMarketWarm(storeId, 0)
}

function marketState(): MarketState {
  g.__storefrontMarketWarm ??= { next: new Map(), last: new Map(), queue: Promise.resolve() }
  return g.__storefrontMarketWarm
}

/**
 * Warms the store's market pages in `delayMs`, or as soon after as the gap between passes allows;
 * an earlier pass already due is enough. Production only: a dev server must not draw a store's
 * every market after each save.
 */
function scheduleMarketWarm(storeId: string, delayMs: number): void {
  if (process.env.NODE_ENV !== 'production') return
  const s = marketState()
  const at = marketPassAt(Date.now(), delayMs, s.last.get(storeId))
  const pending = s.next.get(storeId)
  if (pending && pending.at <= at) return
  if (pending) clearTimeout(pending.timer)
  const timer = setTimeout(() => {
    s.next.delete(storeId)
    s.queue = s.queue
      .then(() => warmMarkets(storeId))
      .catch((error) => logger.warn('market pages not warmed', { storeId, error }))
  }, at - Date.now())
  timer.unref?.()
  s.next.set(storeId, { timer, at })
}

/**
 * A shopper opened one of the store's pages (`proxy-page-response.ts`): the first one this
 * process sees, after a deploy or a quiet day, starts the store's market passes.
 */
export function noteStoreOpen(storeId: string): void {
  const s = marketState()
  if (s.last.has(storeId) || s.next.has(storeId)) return
  scheduleMarketWarm(storeId, MARKET_FIRST_MS)
}

async function warmMarkets(storeId: string): Promise<void> {
  const s = marketState()
  const visits = recentVisits(storeId)
  // Nobody came for a day: stop, until someone does (`noteStoreOpen`).
  if (visits.length === 0) {
    s.last.delete(storeId)
    return
  }
  // A change is settling: the warm it starts asks for this pass again.
  if (state().timers.has(storeId)) return
  const started = Date.now()
  s.last.set(storeId, started)
  const pages = marketPagesToWarm(await storeMarkets(db(), storeId), visits)
  // One market: nothing to keep ready. A market added later is a change, which asks again.
  if (pages.length === 0) return
  scheduleMarketWarm(storeId, MARKET_REFRESH_MS)
  await ready(storeId)
  const loaded = await warmMarketPages(pages, {
    fetchPage,
    changed: () => state().timers.has(storeId),
    busy: () => {
      const queue = renderQueueStats()
      return queue !== null && queue.running + queue.queued > 0
    },
    rest: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  })
  logger.info('storefront market pages warmed', {
    storeId,
    loaded,
    of: pages.length,
    ms: Date.now() - started,
  })
}

/** GETs one page from this server, as its own host would, and reads the answer to the end. */
function fetchPage(page: Omit<PageVisit, 'at'>): Promise<void> {
  return new Promise((resolve) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: Number(process.env.PORT ?? 3100),
        path: page.path,
        method: 'GET',
        timeout: FETCH_TIMEOUT_MS,
        headers: {
          host: page.host,
          'user-agent': WARM_USER_AGENT,
          ...(page.proto ? { 'x-forwarded-proto': page.proto } : {}),
        },
      },
      (res) => {
        res.resume()
        res.on('end', resolve)
        res.on('error', () => resolve())
      },
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve())
    req.end()
  })
}
