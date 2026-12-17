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
import { isPageCurrent, isServable, keptStamp, notePageCopy, pageKey } from './page-copies'
import {
  type PageVisit,
  pagesToWarm,
  pagesToWarmAfterSale,
  recentVisits,
  WARM_USER_AGENT,
} from './recent-pages'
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
 * After a sale (a stock change) the older copies are still shown for a moment, so nothing waits:
 * a page a visitor opens is drawn again at once (`redrawPage`) and the recently viewed ones a few
 * seconds later (`warmAfterSale`), through one queue, one page at a time.
 *
 * Then, for a store with several markets, the home page of each (`market-warm.ts`), slowly and at
 * most every few minutes: their domains get too few visitors to keep their own pages ready.
 */

/** Quiet time after the last change before warming starts. */
export const WARM_QUIET_MS = 3_000
/** One page fetch never holds the warmer longer than this. */
const FETCH_TIMEOUT_MS = 20_000

/** The least time between two passes over a store's pages after sales, however many there are. */
const SALE_PASS_GAP_MS = 10_000
/** A visitor's older copy is sent before its redraw starts: both need the same thread. */
const REDRAW_DELAY_MS = 300
/** The least time between two redraws of one page asked for by its visitors. */
const REDRAW_GAP_MS = 5_000
/** Pages waiting to be redrawn at most, all stores together. */
const MAX_REDRAWS = 64
/** While shoppers' own renders wait for a slot, a redraw looks again this often... */
const QUEUE_CHECK_MS = 500
/** ...and is dropped after this many looks: its copy is past showing by then. */
const QUEUE_CHECKS = 40

type WarmState = { timers: Map<string, ReturnType<typeof setTimeout>>; running: Set<string> }

type MarketState = {
  /** The next pass per store, and when it is due. */
  next: Map<string, { timer: ReturnType<typeof setTimeout>; at: number }>
  /** When each store's last pass started. */
  last: Map<string, number>
  /** One pass at a time in this process: the next one starts when this settles. */
  queue: Promise<void>
}

type Page = Omit<PageVisit, 'at'>

type SaleState = {
  /** The next pass per store. */
  timers: Map<string, ReturnType<typeof setTimeout>>
  lastPass: Map<string, number>
  /** Pages waiting to be drawn again, by store and page: each once. */
  redraws: Map<string, { storeId: string; page: Page }>
  /** When each page's last redraw was asked for. */
  asked: Map<string, number>
  running: boolean
}

const g = globalThis as unknown as {
  __storefrontSaleWarm?: SaleState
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
    for (const page of pages) await drawPage(storeId, page)
  } finally {
    s.running.delete(storeId)
  }
  scheduleMarketWarm(storeId, 0)
}

function saleState(): SaleState {
  g.__storefrontSaleWarm ??= {
    timers: new Map(),
    lastPass: new Map(),
    redraws: new Map(),
    asked: new Map(),
    running: false,
  }
  return g.__storefrontSaleWarm
}

/**
 * A sale moved the store's stock: draws its recently viewed pages again in a few seconds. A run
 * of sales does not push the pass back (the copies being shown run out), only spaces the passes.
 */
export function warmAfterSale(storeId: string): void {
  const s = saleState()
  if (s.timers.has(storeId)) return
  const now = Date.now()
  const at = Math.max(now + WARM_QUIET_MS, (s.lastPass.get(storeId) ?? 0) + SALE_PASS_GAP_MS)
  const timer = setTimeout(() => {
    s.timers.delete(storeId)
    // An edit came after the sale: its own warm draws the pages.
    if (state().timers.has(storeId)) return
    s.lastPass.set(storeId, Date.now())
    for (const page of pagesToWarmAfterSale(storeId)) addRedraw(storeId, page)
    void runRedraws()
    scheduleMarketWarm(storeId, WARM_QUIET_MS)
  }, at - now)
  timer.unref?.()
  s.timers.set(storeId, timer)
}

/** A visitor was shown a page's copy from before the last sale: draws the page again, once. */
export function redrawPage(storeId: string, page: Page): void {
  const s = saleState()
  const key = redrawKey(storeId, page)
  const now = Date.now()
  if (now - (s.asked.get(key) ?? 0) < REDRAW_GAP_MS) return
  if (!addRedraw(storeId, page)) return
  for (const [old, at] of s.asked) if (now - at >= REDRAW_GAP_MS) s.asked.delete(old)
  s.asked.set(key, now)
  const timer = setTimeout(() => void runRedraws(), REDRAW_DELAY_MS)
  timer.unref?.()
}

const redrawKey = (storeId: string, page: Page) => `${storeId}|${pageKey(page)}`

function addRedraw(storeId: string, page: Page): boolean {
  const { redraws } = saleState()
  const key = redrawKey(storeId, page)
  if (redraws.has(key) || redraws.size >= MAX_REDRAWS) return false
  redraws.set(key, { storeId, page })
  return true
}

/** Draws the waiting pages one after another; one run at a time in this process. */
async function runRedraws(): Promise<void> {
  const s = saleState()
  if (s.running) return
  s.running = true
  try {
    for (const [key, { storeId, page }] of s.redraws) {
      s.redraws.delete(key)
      if (isPageCurrent(storeId, pageKey(page)) || !(await shoppersServed())) continue
      await ready(storeId)
      await drawPage(storeId, page)
    }
  } finally {
    s.running = false
  }
}

/** Waits until no shopper's render is queued; false when they keep coming. */
async function shoppersServed(): Promise<boolean> {
  for (let looks = 0; (renderQueueStats()?.queued ?? 0) > 0; looks++) {
    if (looks >= QUEUE_CHECKS) return false
    await new Promise((resolve) => setTimeout(resolve, QUEUE_CHECK_MS))
  }
  return true
}

/**
 * Loads one page and, when the answer was good and no edit came while it was drawn, remembers
 * which version its newest copy shows. A failed draw changes nothing.
 */
async function drawPage(storeId: string, page: Page): Promise<void> {
  const stamp = keptStamp(storeId)
  const ok = await fetchPage(page)
  if (ok && stamp && isServable(storeId, stamp)) notePageCopy(storeId, pageKey(page), stamp)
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
    fetchPage: (page) => drawPage(storeId, page),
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

/**
 * GETs one page from this server, as its own host would, and reads the answer to the end; true
 * when it was drawn (a 200).
 */
function fetchPage(page: Page): Promise<boolean> {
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
        res.on('end', () => resolve(res.statusCode === 200))
        res.on('error', () => resolve(false))
      },
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
    req.end()
  })
}
