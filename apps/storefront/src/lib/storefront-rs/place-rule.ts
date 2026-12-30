/** SOURCE OF TRUTH: the backup rule for orders the Rust storefront places — WHAT: how checkout
 * asks Rust to place an order (`POST /rs/actions/checkout/place`), how each answer is read
 * (`readRustPlace`) and what Next does next (`placeWithRust`) / WHY: with `STOREFRONT_RS_PLACE=1`
 * Rust writes the order, and Next is the backup ONLY when Rust certainly wrote nothing; placing
 * again after Rust may have committed would be a second order. No Next or database imports, so
 * the rule is tested with fakes (place-rule.test.ts).
 *
 * The rule:
 * - `placed` (200 `{placed}`): Rust committed. Next starts the gateway attempt (`payPlaced`,
 *   core `payPlacedOrder`) and never places again.
 * - `refused` (200 `{refused}`) or `handback` (501 + `x-rs-fallback`, 403/404: Rust did not run
 *   the action, or the connection was refused): Rust rolled back / wrote nothing. Next places the
 *   order itself as today (`placeInTs`), which refuses a refused order with TS's own error.
 * - `unknown` (a timeout, a network error once the request may have been sent, a 500 or a proxy's
 *   502/503/504, an answer that is not JSON): Rust may have committed. Next NEVER places; it looks
 *   the order up by the cart (the idempotency key: one order per cart) under the cart's lock
 *   (`findPlaced`), uses it when found (starting its gateway attempt if it is still `created`),
 *   and otherwise throws `CheckingOrderError` so the shopper sees "we could not confirm your
 *   order" and taps Pay again (a second Pay finds the cart converted and gets the same order).
 */
import { randomUUID } from 'node:crypto'
import { HONO_FORWARD_HEADER, HONO_HOST_HEADER, honoForwardToken } from '../hono-island/route'

/** `PlaceOrderResult` as Rust answers it (the same shape as core's). */
export type RustPlaced = {
  orderId: string
  orderNumber: number
  draftNumber: number | null
  resumedDraft: boolean
  attemptId: string | null
  paymentStatus: string
  session: unknown
  replayed: boolean
  depositPaise: number
  balanceDuePaise: number
}

export type RustPlaceOutcome =
  | { kind: 'placed'; placed: RustPlaced }
  | { kind: 'refused'; code: string }
  | { kind: 'handback'; reason: string }
  | { kind: 'unknown'; reason: string }

/** Rust may take a moment longer than the cart actions: it writes the whole order. */
export const PLACE_TIMEOUT_MS = 15_000

/** Thrown when Rust may have placed the order and no order is found for the cart. */
export class CheckingOrderError extends Error {
  constructor(readonly reason: string) {
    super(`could not confirm the Rust order: ${reason}`)
    this.name = 'CheckingOrderError'
  }
}

/** True for a fetch error that says nothing reached the server (nobody listening). */
function neverSent(err: unknown): boolean {
  const cause = (err as { cause?: { code?: string } } | null)?.cause
  return cause?.code === 'ECONNREFUSED'
}

const isPlaced = (v: unknown): v is RustPlaced =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as RustPlaced).orderId === 'string' &&
  typeof (v as RustPlaced).orderNumber === 'number'

/** Reads Rust's answer (or the fetch failure) by the rule above. */
export async function readRustPlace(
  res: Response | null,
  failure: unknown = null,
): Promise<RustPlaceOutcome> {
  if (!res) {
    const name = failure instanceof Error || failure instanceof DOMException ? failure.name : ''
    if (name === 'TimeoutError' || name === 'AbortError')
      return { kind: 'unknown', reason: 'timeout' }
    if (neverSent(failure)) return { kind: 'handback', reason: 'unreachable' }
    return { kind: 'unknown', reason: 'network error' }
  }
  if (res.status === 501) {
    await res.body?.cancel().catch(() => undefined)
    return { kind: 'handback', reason: res.headers.get('x-rs-fallback') ?? 'status-501' }
  }
  // Refused before the action ran: a bad signature, or a server without the route.
  if (res.status === 403 || res.status === 404) {
    await res.body?.cancel().catch(() => undefined)
    return { kind: 'handback', reason: `status-${res.status}` }
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined)
    return { kind: 'unknown', reason: `status-${res.status}` }
  }
  const body = (await res.json().catch(() => null)) as {
    placed?: unknown
    refused?: { code?: unknown } | null
  } | null
  if (body && isPlaced(body.placed)) return { kind: 'placed', placed: body.placed }
  if (body?.refused && typeof body.refused.code === 'string') {
    return { kind: 'refused', code: body.refused.code }
  }
  return { kind: 'unknown', reason: 'answer not understood' }
}

export type RustPlaceAsk = {
  url: string
  secret: string
  storeId: string
  host: string
  /** The shopper's request headers (cookies, market headers), passed on like askRustAction. */
  headers: Headers
  body: Record<string, unknown>
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/** Request headers never passed on (as askRustAction). */
const DROP = new Set([
  'connection',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
  'keep-alive',
  'upgrade',
  'host',
  HONO_FORWARD_HEADER,
  HONO_HOST_HEADER,
])

/** `POST /rs/actions/checkout/place`, signed like every Rust action, read by the rule. */
export async function askRustPlace(ask: RustPlaceAsk): Promise<RustPlaceOutcome> {
  const out = new Headers()
  ask.headers.forEach((value, name) => {
    if (!DROP.has(name)) out.set(name, value)
  })
  out.set('content-type', 'application/json')
  out.set(HONO_HOST_HEADER, ask.host)
  const nonce = randomUUID().replaceAll('-', '')
  out.set(
    HONO_FORWARD_HEADER,
    honoForwardToken(ask.secret, { storeId: ask.storeId, host: ask.host, nonce }),
  )
  const abort = new AbortController()
  const timer = setTimeout(
    () => abort.abort(new DOMException('timeout', 'TimeoutError')),
    ask.timeoutMs ?? PLACE_TIMEOUT_MS,
  )
  try {
    const res = await (ask.fetchImpl ?? fetch)(`${ask.url}/rs/actions/checkout/place`, {
      method: 'POST',
      headers: out,
      body: JSON.stringify(ask.body),
      cache: 'no-store',
      redirect: 'manual',
      signal: abort.signal,
    })
    return await readRustPlace(res)
  } catch (err) {
    // A body that stopped half way is a network error after the request was sent.
    return readRustPlace(null, err)
  } finally {
    clearTimeout(timer)
  }
}

/** What `placeWithRust` needs; the storefront passes the real ones (place-write.ts). */
export type PlaceDeps<R> = {
  askRust: () => Promise<RustPlaceOutcome>
  /** Today's path: core `placeOrderAndPay`. */
  placeInTs: () => Promise<R>
  /** After Rust committed (or the order was found): core `payPlacedOrder`. */
  payPlaced: (placed: RustPlaced) => Promise<R>
  /** The cart's order under its lock (core `findPlacedForCart`); null when it has none. */
  findPlaced: () => Promise<RustPlaced | null>
  /** One row of the hand-back log (`rust_handback`, path `place:<kind>`). Never throws. */
  log: (path: string, reason: string) => Promise<void>
}

/** The backup rule (see the header). */
export async function placeWithRust<R>(deps: PlaceDeps<R>): Promise<R> {
  const got = await deps.askRust()
  if (got.kind === 'placed') {
    await deps.log('place', 'placed')
    return deps.payPlaced(got.placed)
  }
  if (got.kind === 'refused' || got.kind === 'handback') {
    await deps.log(
      'place',
      got.kind === 'refused' ? `refused:${got.code}` : `handback:${got.reason}`,
    )
    return deps.placeInTs()
  }
  await deps.log('place', `unknown:${got.reason}`)
  let found: RustPlaced | null
  try {
    found = await deps.findPlaced()
  } catch (err) {
    // The cart is still locked (Rust still writing) or the database did not answer.
    throw new CheckingOrderError(
      `${got.reason}; lookup failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
  if (!found) throw new CheckingOrderError(`${got.reason}; no order for the cart`)
  await deps.log('place', 'unknown:found')
  return deps.payPlaced(found)
}
