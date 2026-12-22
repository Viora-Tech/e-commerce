/**
 * The "Return or claim" page's proof that a shopper may act on one order without signing in.
 * After the order number, its phone or email and the emailed code, the page keeps a signed,
 * short-lived token for that one order in an httpOnly cookie; a second, shorter one remembers
 * which order a code was sent for between "Send me a code" and "Continue". Both are signed for
 * one store, so a token minted on one shop opens nothing on another. Pure apart from the HMAC.
 */
import { signOrderToken, verifyOrderToken } from '@commerce/core'

/** Cookie holding the access token for the one order being returned. */
export const RETURNS_ACCESS_COOKIE = 'wc_ra'
/** Long enough to pick items, film the unboxing and send; then the code is asked again. */
export const RETURNS_ACCESS_MAX_AGE = 30 * 60
/** Cookie naming the order a code was just sent for. */
export const RETURNS_PENDING_COOKIE = 'wc_rp'
/** The code itself lives 10 minutes (`LOGIN_CODE_TTL_MS`). */
export const RETURNS_PENDING_MAX_AGE = 10 * 60

type Purpose = 'access' | 'pending'

const purposeOf = (kind: Purpose, storeId: string) => `returns-${kind}:${storeId}`
const ttlOf = (kind: Purpose) =>
  (kind === 'access' ? RETURNS_ACCESS_MAX_AGE : RETURNS_PENDING_MAX_AGE) * 1000

/** A token for `orderId` on `storeId`, good for the cookie's life. */
export function returnsToken(
  kind: Purpose,
  storeId: string,
  orderId: string,
  secret: string,
  now = new Date(),
): string {
  return signOrderToken(purposeOf(kind, storeId), orderId, secret, ttlOf(kind), now)
}

/** The order a token opens on this store, or null when it is missing, forged, foreign or old. */
export function returnsTokenOrder(
  kind: Purpose,
  storeId: string,
  token: string | null | undefined,
  secret: string,
  now = new Date(),
): string | null {
  if (!token) return null
  const r = verifyOrderToken(purposeOf(kind, storeId), token, secret, now)
  return r.ok ? r.orderId : null
}

/** "a••••@gmail.com": enough to recognise the inbox, not enough to learn it. */
export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.trim().split('@')
  if (!user || !domain) return '••••'
  return `${user.slice(0, 1)}••••@${domain}`
}
