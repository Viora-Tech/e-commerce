/** SOURCE OF TRUTH: Year recap links — WHAT: the signed token in a customer's private recap link (`/recap/<token>`), and the staff preview token / WHY: the page opens without signing in, so the token alone must say whose recap it is, for which store and year, and until when */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { dayStart } from '@commerce/dates'

/*
 * `<customer>.<year>.<expiresMs>.<mac>`: HMAC-SHA256 over a purpose- and store-prefixed body,
 * so a recap token can never be replayed as an order or balance token, nor on another store.
 * The preview token (admin "Open full preview") is the same shape with its own purpose and a
 * short life; its customer may be `sample-full` or `sample-one` (the built-in sample story).
 */

export type RecapLinkPurpose = 'recap' | 'recap-preview'

/** A staff preview link works for two hours. */
export const RECAP_PREVIEW_TTL_MS = 2 * 3_600_000

/** The built-in sample stories a preview can show when the store has no fitting customer. */
const RECAP_SAMPLES = ['sample-full', 'sample-one'] as const
export type RecapSample = (typeof RECAP_SAMPLES)[number]

const TOKEN = /^([0-9a-f-]{36}|sample-full|sample-one)\.(\d{4})\.(\d{10,15})\.([A-Za-z0-9_-]{43})$/

const mac = (purpose: RecapLinkPurpose, storeId: string, body: string, secret: string) =>
  createHmac('sha256', secret).update(`${purpose}:${storeId}:${body}`).digest('base64url')

/** The moment a link that ends on `day` (yyyy-mm-dd, store time) stops: the next midnight. */
export function linkExpiry(day: string, timeZone?: string): Date {
  return new Date(dayStart(day, timeZone).getTime() + 86_400_000)
}

export function signRecapToken(
  input: {
    purpose: RecapLinkPurpose
    storeId: string
    customerId: string
    year: number
    expiresAt: Date
  },
  secret: string,
): string {
  const body = `${input.customerId}.${input.year}.${input.expiresAt.getTime()}`
  return `${body}.${mac(input.purpose, input.storeId, body, secret)}`
}

export type VerifiedRecapToken =
  | { ok: true; purpose: RecapLinkPurpose; customerId: string; year: number; expiresAt: Date }
  | { ok: false; reason: 'malformed' | 'expired' | 'signature' }

/** Checks the token against both purposes; a sample customer is only valid in a preview. */
export function verifyRecapToken(
  token: string,
  storeId: string,
  secret: string,
  now = new Date(),
): VerifiedRecapToken {
  const m = TOKEN.exec(token)
  if (!m) return { ok: false, reason: 'malformed' }
  const [, customerId, year, expires, sig] = m as unknown as [
    string,
    string,
    string,
    string,
    string,
  ]
  const body = `${customerId}.${year}.${expires}`
  const given = Buffer.from(sig)
  const purpose = (['recap', 'recap-preview'] as const).find((p) => {
    const want = Buffer.from(mac(p, storeId, body, secret))
    return want.length === given.length && timingSafeEqual(want, given)
  })
  if (!purpose) return { ok: false, reason: 'signature' }
  if (purpose === 'recap' && customerId.startsWith('sample-')) {
    return { ok: false, reason: 'signature' }
  }
  const expiresAt = new Date(Number(expires))
  if (expiresAt.getTime() < now.getTime()) return { ok: false, reason: 'expired' }
  return { ok: true, purpose, customerId, year: Number(year), expiresAt }
}

/** The public address of a recap: `<origin>/recap/<token>`. */
export function recapUrl(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/recap/${token}`
}
