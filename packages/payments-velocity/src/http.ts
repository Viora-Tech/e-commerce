/**
 * SOURCE OF TRUTH KEYWORDS: velocityRequest, VelocityApiError, VELOCITY_TIMEOUT_MS, Velocity hosts
 * WHAT:  One server call to Velocity's partner API: the host for Sandbox or Live, Basic auth with
 *        the API key and secret, the `X-Merchant-ID` header, a timeout, and an error that carries
 *        Velocity's own message with the HTTP status.
 * WHY:   Every Velocity call goes through here so hosts, auth and timeouts live in one place.
 *        Hosts and headers are from Velocity's "BNPL Integration — Checkout Partner API
 *        Documentation" V4 (Base URL, Authentication, Headers).
 * WHERE: VelocityProvider (velocity.ts).
 */

import { testBaseUrl } from '@commerce/payments'

/** Server APIs ("Base URL"). */
const API_HOSTS = {
  test: 'https://loki.stagingvelocity.in',
  live: 'https://loki.velocity.in',
} as const

/** The hosted payment page the shopper is sent to ("Frontend Flow", Base URL). */
export const CHECKOUT_HOSTS = {
  test: 'https://checkout.stagingvelocity.in',
  live: 'https://checkout.velocity.in',
} as const

/** How long one Velocity call may take before we give up on it. */
export const VELOCITY_TIMEOUT_MS = 15_000

export class VelocityApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export type VelocityKeys = {
  merchantId: string
  apiKey: string
  apiSecret: string
  mode: 'test' | 'live'
}

export type VelocityCall = {
  method: 'GET' | 'POST' | 'PATCH'
  path: string
  body?: unknown
  /** Override the default timeout (the eligibility check gives up sooner). */
  timeoutMs?: number | undefined
}

/** `Authorization: Basic <base64(API_KEY:API_SECRET)>`. */
const velocityBasicAuth = (keys: Pick<VelocityKeys, 'apiKey' | 'apiSecret'>): string =>
  `Basic ${Buffer.from(`${keys.apiKey}:${keys.apiSecret}`).toString('base64')}`

export async function velocityRequest<T>(
  fetchImpl: typeof fetch,
  keys: VelocityKeys,
  call: VelocityCall,
): Promise<T> {
  // Tests only: VELOCITY_BASE_URL points every call at a local fake (loopback only in production).
  const url = new URL(call.path, testBaseUrl('VELOCITY_BASE_URL') || API_HOSTS[keys.mode])
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: velocityBasicAuth(keys),
    'x-merchant-id': keys.merchantId,
  }
  const init: RequestInit = { method: call.method, headers }
  if (call.body !== undefined) init.body = JSON.stringify(call.body)
  const timeoutMs = call.timeoutMs ?? VELOCITY_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  init.signal = controller.signal
  let res: Response
  let text: string
  try {
    res = await fetchImpl(url.toString(), init)
    text = await res.text()
  } catch (err) {
    if (controller.signal.aborted)
      throw new Error(`Velocity did not answer in ${timeoutMs / 1000}s`)
    throw err
  } finally {
    clearTimeout(timer)
  }
  let json: unknown = {}
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = {}
    }
  }
  const o = (json ?? {}) as { success?: unknown; message?: unknown; error?: unknown }
  // Answers carry `success: false` with a message on failure; a 200 with that is a failure too.
  const failed = !res.ok || o.success === false
  if (failed) {
    const words =
      typeof o.message === 'string' && o.message
        ? o.message
        : typeof o.error === 'string' && o.error
          ? o.error
          : `Velocity request failed (${res.status})`
    throw new VelocityApiError(words, res.ok ? 400 : res.status)
  }
  return json as T
}
