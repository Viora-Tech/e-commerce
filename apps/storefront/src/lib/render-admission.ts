import { busyPageContent } from '@/data/errors'
import { BUSY_WAIT_MS, PRIORITY, type QueueLimits, type RenderGate } from './render-gate'

/**
 * Who may join the render queue (`render-gate.ts`). On 6 Dec 2026 thirteen of Waimers' footer and
 * menu pages were asked for within ~2 s by ordinary browser user agents; the line reached 170
 * waiters, the oldest 63 s, and the storefront ran out of heap. The gate only turned crawlers away,
 * so visitors queued without limit. Now:
 *
 * - With nobody waiting, everyone gets in.
 * - A prefetch or prerender (the router's or the browser's) is first out: shed whenever anyone waits.
 * - A crawler is shed once someone has waited `BUSY_WAIT_MS` (as before).
 * - A visitor or crawler is shed once `soft` (STOREFRONT_RENDER_QUEUE_MAX, 24) wait or the oldest
 *   has waited `OVERLOAD_WAIT_MS`.
 * - A shopper (cart or sign-in cookie) keeps its place until `hard` (4 × soft) wait.
 *
 * A shed request is not refused outright: what the render cache holds still costs no slot, so the
 * proxy lets a plain HTML page through for its cached parts only (`noWait`) and the route answers
 * a miss with `busyResponse()`; any other page gets `busyResponse()` from the proxy itself.
 */

/** Once someone has waited this long, visitors stop joining the line. */
export const OVERLOAD_WAIT_MS = 15_000
/** What the busy answer tells a person's browser, in seconds. */
export const BUSY_RETRY_S = 5

type AdmissionInput = {
  gate: Pick<RenderGate, 'stats'>
  limits: QueueLimits
  priority: (typeof PRIORITY)[keyof typeof PRIORITY]
  /** A prefetch or prerender (`isSpeculative`). */
  speculative: boolean
}

/** Whether this page request may join the line (`queue`) or is shed. */
export function admission(input: AdmissionInput): 'queue' | 'shed' {
  const { queued, oldestWaitMs } = input.gate.stats()
  if (queued === 0) return 'queue'
  if (input.speculative) return 'shed'
  if (input.priority === PRIORITY.shopper) return queued >= input.limits.hard ? 'shed' : 'queue'
  if (input.priority === PRIORITY.bot && oldestWaitMs >= BUSY_WAIT_MS) return 'shed'
  // A cap of Infinity (`STOREFRONT_RENDER_QUEUE_MAX=0`) turns the wait rule off too.
  if (input.limits.soft === Number.POSITIVE_INFINITY) return 'queue'
  return queued >= input.limits.soft || oldestWaitMs >= OVERLOAD_WAIT_MS ? 'shed' : 'queue'
}

/**
 * A request the router or the browser sent ahead of a click: Next's `<Link>` prefetch, speculation
 * rules (`Sec-Purpose: prefetch` or `prefetch;prerender`), `<link rel=prefetch>` (`Purpose`) and
 * Firefox (`X-Moz`). Unlike `referral-click.ts`, a prerender counts: it costs the same render.
 */
export function isSpeculative(headers: Headers): boolean {
  if (headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch')) {
    return true
  }
  const purpose = `${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''}`
  if (/prefetch|prerender/i.test(purpose)) return true
  return /prefetch/i.test(headers.get('x-moz') ?? '')
}

/** The busy page: a few hundred bytes, no assets, and it reloads itself after `BUSY_RETRY_S`. */
export function busyPageHtml(): string {
  const c = busyPageContent
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="refresh" content="${BUSY_RETRY_S}">`,
    '<meta name="robots" content="noindex">',
    `<title>${c.title}</title></head>`,
    '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:6rem auto;padding:0 1rem;text-align:center">',
    `<h1 style="font-size:1.5rem">${c.title}</h1><p>${c.body}</p>`,
    `<p><a href="">${c.retry}</a></p></body></html>`,
  ].join('')
}

/** The fast 503 for a shed page request. */
export function busyResponse(method = 'GET'): Response {
  return new Response(method === 'HEAD' ? null : busyPageHtml(), {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'retry-after': String(BUSY_RETRY_S),
      'cache-control': 'no-store',
      'x-storefront-render': 'busy',
    },
  })
}

/** How often a shed is logged: the first, then at most one line per window with the count. */
const SHED_LOG_EVERY_MS = 10_000

/**
 * Notes a shed request; returns what to log now (at most once per `SHED_LOG_EVERY_MS`), with the
 * headers that say what sent it, so the next burst's source shows in the logs.
 */
export function noteShed(
  gate: RenderGate,
  state: { lastLogAt: number },
  request: { path: string; headers: Headers },
  now: number,
): Record<string, unknown> | null {
  gate.shed++
  if (now - state.lastLogAt < SHED_LOG_EVERY_MS) return null
  state.lastLogAt = now
  const h = request.headers
  return {
    ...gate.stats(),
    path: request.path,
    userAgent: h.get('user-agent'),
    referer: h.get('referer'),
    secFetchSite: h.get('sec-fetch-site'),
    secFetchMode: h.get('sec-fetch-mode'),
    secFetchDest: h.get('sec-fetch-dest'),
    secPurpose: h.get('sec-purpose') ?? h.get('purpose'),
    routerPrefetch: h.has('next-router-prefetch'),
  }
}
