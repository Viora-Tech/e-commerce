import type { SavedOrderStep } from './saved-order'
import type { PushOrderResult } from './types'

export type CourierErrorKind =
  | 'auth'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'bad_response'
  | 'not_configured'
  | 'rejected'

/**
 * A courier call that did not produce an answer. Distinct from "the courier
 * said no" so callers can fall back to configured transit days instead of
 * telling a customer in a perfectly serviceable pincode that we cannot deliver.
 */
export class CourierError extends Error {
  readonly kind: CourierErrorKind
  readonly provider: string
  readonly status: number | undefined
  /** A refusal the admin can explain better than the sentence, with the facts it needs. */
  readonly detail: CourierErrorDetail | undefined
  /**
   * The courier's own words for a 4xx refusal ("Order already exists"), read from its error
   * body. Shown to staff only; a shopper never sees a courier's text.
   */
  readonly reason: string | undefined
  /**
   * The booking failed, but the order now waits in the courier's panel unbooked, under these ids
   * (the store's "Send to courier panel when booking fails", `keepUnbookedOnFailure`). Core
   * remembers it as a pending order (`courier_order`), so booking again books that one.
   */
  readonly held: PushOrderResult | undefined

  constructor(
    kind: CourierErrorKind,
    provider: string,
    message: string,
    options?: {
      status?: number | undefined
      cause?: unknown
      detail?: CourierErrorDetail | undefined
      reason?: string | undefined
      held?: PushOrderResult | undefined
    },
  ) {
    super(message, { cause: options?.cause })
    this.name = 'CourierError'
    this.kind = kind
    this.provider = provider
    this.status = options?.status
    this.detail = options?.detail
    this.reason = options?.reason
    this.held = options?.held
  }
}

const REASON_KEYS = [
  'message',
  'msg',
  'remarks',
  'remark',
  // Delhivery's refusal field ("rmk": "Crashing while saving package ...").
  'rmk',
  'error',
  'errors',
  'reason',
  'error_message',
  'errormessage',
  'description',
  'detail',
  // RapidShyp's Update Order names the fields it left as they were ("packageDetails").
  'not_updated_fields',
  // A wrapper object around the real answer.
  'data',
  'result',
]
const MAX_REASON = 200
/** Keys whose values never go into a reason: credentials and links. */
const SECRET_KEY = /token|key|secret|password|auth|url|link|path/i
const URL_TEXT = /https?:\/\/\S+/gi

/** The first readable reason in a courier's JSON error body (nested two levels), or null. */
function reasonFrom(value: unknown, depth = 0): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (depth > 2 || value === null || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    const parts = value.map((v) => reasonFrom(v, depth + 1)).filter((v): v is string => !!v)
    return parts.length ? parts.join('; ') : null
  }
  // Keys are matched case-blind: some couriers answer `Message` or `Remarks`.
  const byKey = new Map(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), v]),
  )
  for (const key of REASON_KEYS) {
    const found = reasonFrom(byKey.get(key), depth + 1)
    if (!found) continue
    return key === 'not_updated_fields' ? `not updated: ${found}` : found
  }
  return null
}

/**
 * A JSON error body with no field we know, as short text staff can still read: its own keys and
 * values, credentials, links and URLs left out (`{"status":"failure","partial_update":false}`).
 */
function bodySnippet(body: unknown): string | null {
  const scrubbed = JSON.stringify(body, (key, v) => {
    if (key && SECRET_KEY.test(key)) return undefined
    return typeof v === 'string' ? v.replace(URL_TEXT, '[link]') : v
  })
  if (!scrubbed || scrubbed === '{}' || scrubbed === '[]' || scrubbed === 'null') return null
  return scrubbed
}

/**
 * Why a courier refused a request, from its error body: the JSON message or remarks, else the
 * JSON body itself in short (no credentials or links), else short plain text. HTML error pages
 * and empty bodies give undefined (`courierFetch` says which it was).
 */
export async function courierRefusalReason(response: Response): Promise<string | undefined> {
  return (await readRefusal(response)).reason
}

type Refusal = { reason: string | undefined; empty: 'empty' | 'html' | null }

async function readRefusal(response: Response): Promise<Refusal> {
  const text = await response.text().catch(() => '')
  if (!text.trim()) return { reason: undefined, empty: 'empty' }
  let reason: string | null
  try {
    const body: unknown = JSON.parse(text)
    reason = reasonFrom(body) ?? bodySnippet(body)
  } catch {
    if (/<[a-z!]/i.test(text)) return { reason: undefined, empty: 'html' }
    reason = text.trim().replace(URL_TEXT, '[link]')
  }
  if (!reason) return { reason: undefined, empty: 'empty' }
  const flat = reason.replace(/\s+/g, ' ')
  return {
    reason: flat.length > MAX_REASON ? `${flat.slice(0, MAX_REASON - 1)}…` : flat,
    empty: null,
  }
}

const NO_REASON = { empty: 'an empty reply', html: 'an error page' } as const

/**
 * `no_pickup_location`: the courier has no pickup location (warehouse) by the name we sent; the
 * admin shows the exact name and where to find the right one on the courier's dashboard.
 */
export type CourierErrorDetail =
  | { code: 'no_pickup_location'; pickupLocationName: string }
  /** The booking stands, but the courier has not made its label yet: try again later. */
  | { code: 'label_not_ready' }
  /**
   * The courier's tracking has no record of this waybill at all. The tracker turns it into one
   * note on the order once the shipment is old enough (`flagUntrackedShipment` in core), the same
   * for every courier that says so (RapidShyp, 28 Nov 2026; Delhivery answers through `trackMany`).
   */
  | { code: 'no_record' }
  /** The courier holds the order but the booking is not finished (ShipGlobal); `step` says why. */
  | { code: 'saved_order'; step: SavedOrderStep; number: string; said?: string }
  /** The courier has an order with this invoice number; `replaced` was cancelled just before. */
  | { code: 'order_exists'; invoice: string; said: string; replaced?: string }
  /** The courier took the order and sent back no number: the names of the fields it did send. */
  | { code: 'no_number'; invoice: string; fields: string; said?: string; orderId?: string }
  /** The courier did not answer, so the order may be there. */
  | { code: 'maybe_saved'; invoice: string }

/**
 * The courier answered and said no: a `rejected`, or a 4xx other than a login or rate limit
 * (`courierFetch` calls those `unavailable`). A timeout or outage is not one: the courier may
 * have booked, so nothing is left in its panel on the strength of it.
 */
export const isCourierRefusal = (error: unknown): error is CourierError =>
  error instanceof CourierError &&
  (error.kind === 'rejected' ||
    (error.kind === 'unavailable' &&
      error.status !== undefined &&
      error.status >= 400 &&
      error.status < 500))

/** The same refusal, now saying its order waits unbooked in the courier's panel (`held`). */
export function heldRefusal(error: CourierError, held: PushOrderResult): CourierError {
  return new CourierError(error.kind, error.provider, error.message, {
    status: error.status,
    reason: error.reason,
    detail: error.detail,
    cause: error,
    held,
  })
}

/** A tracking call the courier answered with "no record of this waybill" (`no_record`). */
export const courierHasNoRecord = (error: unknown): boolean =>
  error instanceof CourierError && error.detail?.code === 'no_record'

/**
 * Wall-clock budget for a courier call.
 *
 * The storefront is waiting on this behind a server action, so a courier that
 * hangs turns into a product page that looks broken. Six seconds is long enough
 * for a cold round-trip and short enough that the customer sees the fallback
 * rather than a spinner.
 */
export const COURIER_TIMEOUT_MS = 6_000

/**
 * Assumed parcel weight when a variant has none, in grams.
 *
 * 500g is a mid-range mouse in retail packaging - the modal product for the
 * first store on this platform. It only keeps a rate call from erroring; it is
 * not a substitute for the merchant entering real weights.
 */
export const ASSUMED_WEIGHT_GRAMS = 500

/**
 * fetch() with a hard timeout, uniform error mapping and no retries.
 *
 * No retries on purpose: the caller is a synchronous storefront request with
 * its own budget, and a retry against a rate-limited API makes the rate limit
 * worse. Retrying belongs in the background tracking job, not here.
 *
 * The URL is never included in an error message. It carries the PIN code and
 * the token-bearing host, and these messages end up in logs that are read more
 * widely than the credential store.
 */
export async function courierFetch(
  provider: string,
  url: string,
  init: RequestInit & {
    timeoutMs?: number | undefined
    fetchImpl?: typeof fetch | undefined
  } = {},
): Promise<Response> {
  const { timeoutMs = COURIER_TIMEOUT_MS, fetchImpl = fetch, ...rest } = init
  try {
    const response = await fetchImpl(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) })
    if (response.status === 401 || response.status === 403) {
      // A 401/403 is not always the login: a courier also answers 403 for a shipment that is
      // not in this account, or a step the plan does not allow. Show its own words when it
      // gives any, so staff are not sent to re-type a password that works.
      const reason = (await readRefusal(response)).reason
      throw new CourierError(
        'auth',
        provider,
        reason
          ? `${provider} refused the request (HTTP ${response.status}): ${reason}`
          : `${provider} rejected the credentials.`,
        { status: response.status, reason },
      )
    }
    if (response.status === 429) {
      throw new CourierError('rate_limited', provider, `${provider} is rate limiting us.`, {
        status: response.status,
      })
    }
    if (!response.ok) {
      // A 4xx is the courier refusing what we sent: keep its reason for staff.
      const refusal: Refusal | null = response.status < 500 ? await readRefusal(response) : null
      const reason = refusal?.reason
      // No reason to show: say what came back, so "HTTP 400" is never all staff see.
      const why = refusal?.empty ? ` with ${NO_REASON[refusal.empty]}, no reason given` : ''
      throw new CourierError(
        'unavailable',
        provider,
        reason
          ? `${provider} refused the request: ${reason}`
          : `${provider} returned HTTP ${response.status}${why}.`,
        { status: response.status, reason },
      )
    }
    return response
  } catch (error) {
    if (error instanceof CourierError) throw error
    // AbortSignal.timeout rejects with a TimeoutError DOMException; every other
    // fetch rejection is a transport failure (DNS, TLS, connection reset).
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new CourierError(
        'timeout',
        provider,
        `${provider} did not answer within ${timeoutMs}ms.`,
        {
          cause: error,
        },
      )
    }
    throw new CourierError('unavailable', provider, `Could not reach ${provider}.`, {
      cause: error,
    })
  }
}

/** Parse a JSON body, turning a surprise HTML error page into a typed failure. */
export async function courierJson<T>(provider: string, response: Response): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch (error) {
    throw new CourierError(
      'bad_response',
      provider,
      `${provider} returned a non-JSON body (${text.slice(0, 120)}).`,
      { cause: error },
    )
  }
}
