import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * The signed hand-off from the Next storefront to a server beside it (the Rust storefront,
 * `apps/storefront-rs`; the Hono product page service while it lasts), and the circuit breaker
 * that rests such a server after repeated failures. Pure apart from the HMAC; no Next imports
 * (the proxy reads it).
 *
 * The wire values are shared with `apps/storefront-rs/src/platform/forward.rs`: the header names
 * and the signed label `hono-forward|<store>|<host>|<nonce>` keep their Hono-era spelling and
 * change only together with that file.
 */

/** Marks a request the Next storefront forwards; carries the outer nonce, signed. */
export const RUST_FORWARD_HEADER = 'x-hono-forward'

/** The Host the shopper asked for (fetch sets its own `host`); covered by the signature. */
export const RUST_HOST_HEADER = 'x-hono-host'

/** What a forward is signed for: the store, the shopper's host and the outer nonce. */
type Forward = { storeId: string; host: string; nonce: string }

const sign = (secret: string, f: Forward) =>
  createHmac('sha256', secret)
    .update(`hono-forward|${f.storeId}|${f.host}|${f.nonce}`)
    .digest('base64url')

/** The forward header's value: the outer request's nonce, signed for this store and host. */
export function rustForwardToken(secret: string, f: Forward): string {
  return `${f.nonce}.${sign(secret, f)}`
}

/**
 * The nonce a verified forward carries, so the server writes the page with the nonce the
 * outer response's CSP names and trusts the store and market headers beside it; null otherwise.
 */
export function rustForwardNonce(
  secret: string,
  to: { storeId: string | null; host: string | null },
  value: string | null,
): string | null {
  const { storeId, host } = to
  if (!secret || !storeId || !host || !value) return null
  const dot = value.lastIndexOf('.')
  if (dot <= 0) return null
  const nonce = value.slice(0, dot)
  if (!/^[A-Za-z0-9+/=_-]{8,64}$/.test(nonce)) return null
  const given = Buffer.from(value.slice(dot + 1))
  const want = Buffer.from(sign(secret, { storeId, host, nonce }))
  return given.length === want.length && timingSafeEqual(given, want) ? nonce : null
}

/** Failures in a row before the server rests, and for how long. */
export const BREAKER_FAILURES = 5
export const BREAKER_REST_MS = 30_000

export type Breaker = { failures: number; restUntil: number }

/** A verdict on a server's answer: used, or why not and whether that counts as a failure. */
export type BreakerVerdict = { use: true } | { use: false; reason: string; failure: boolean }

/**
 * A small circuit breaker: after `BREAKER_FAILURES` failures in a row, nothing goes to the
 * server for `BREAKER_REST_MS`, so a down server costs shoppers one timeout each only five
 * times, not on every page. One good answer closes it again.
 */
export function rustBreaker(state: Breaker, now: number) {
  return {
    resting: () => state.restUntil > now,
    note: (verdict: BreakerVerdict) => {
      if (verdict.use) {
        state.failures = 0
        state.restUntil = 0
        return
      }
      if (!verdict.failure) return
      state.failures += 1
      if (state.failures >= BREAKER_FAILURES) {
        state.failures = 0
        state.restUntil = now + BREAKER_REST_MS
      }
    },
  }
}
