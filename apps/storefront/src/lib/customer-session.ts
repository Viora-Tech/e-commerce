import 'server-only'
import { settingsSecret } from '@commerce/config'
import { customerForSession, type SignedInCustomer, safeNextPath } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { inStore } from './store-context'

/**
 * The shopper's session cookie. Host-only (no Domain), so each store's hostname
 * has its own; the token is looked up under that store's RLS scope, so a cookie
 * carried to another store resolves to nobody.
 */
export const CUSTOMER_COOKIE = 'wc_customer'

export async function readCustomerToken(): Promise<string | null> {
  return (await cookies()).get(CUSTOMER_COOKIE)?.value ?? null
}

/**
 * `persistent: false` ("Remember this device" unticked) writes a session cookie the
 * browser drops when it closes; the server-side session still expires on its own.
 */
export async function writeCustomerToken(
  token: string,
  expiresAt: Date,
  persistent = true,
): Promise<void> {
  const proto = (await headers()).get('x-forwarded-proto')
  ;(await cookies()).set(CUSTOMER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Secure in production whatever the proxy forwards: a missing x-forwarded-proto must
    // never send a 90-day session cookie over plain http.
    secure: proto === 'https' || process.env.NODE_ENV === 'production',
    path: '/',
    ...(persistent ? { expires: expiresAt } : {}),
  })
}

/**
 * Set beside the session cookie by "Sign in as customer" (admin), so the layout knows to look
 * up the session and draw the "Signed in as … by staff" bar. Only a hint: the bar shows only
 * when the session itself records a staff member; ordinary shoppers never pay for the lookup.
 */
const STAFF_MARKER_COOKIE = 'wc_staff_as'

export async function writeStaffMarker(expiresAt: Date): Promise<void> {
  const proto = (await headers()).get('x-forwarded-proto')
  ;(await cookies()).set(STAFF_MARKER_COOKIE, '1', {
    httpOnly: true,
    sameSite: 'lax',
    secure: proto === 'https' || process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  })
}

export async function hasStaffMarker(): Promise<boolean> {
  return (await cookies()).get(STAFF_MARKER_COOKIE)?.value === '1'
}

export async function clearCustomerToken(): Promise<void> {
  const jar = await cookies()
  jar.delete(CUSTOMER_COOKIE)
  jar.delete(STAFF_MARKER_COOKIE)
}

/** The signed-in shopper for this request, or null. Deduplicated per render. */
export const currentCustomer = cache(async (storeId: string): Promise<SignedInCustomer | null> => {
  const token = await readCustomerToken()
  if (!token) return null
  return inStore(storeId, (tx) => customerIn(tx, storeId, token))
})

/** As `currentCustomer`, read in the caller's transaction (no second connection taken). */
export async function customerIn(
  tx: StoreTx,
  storeId: string,
  token?: string | null,
): Promise<SignedInCustomer | null> {
  const t = token ?? (await readCustomerToken())
  if (!t) return null
  return customerForSession({ storeId, tx }, t, settingsSecret())
}

/**
 * True only when this request's session was opened by the store's staff ("Sign in as customer"
 * in the admin), as the session row records it; the marker cookie alone proves nothing, it only
 * saves ordinary shoppers the lookup. Decides who sees a gateway's sandbox (`staffOnlyNow`).
 */
export const isStaffShopper = cache(async (storeId: string): Promise<boolean> => {
  if (!(await hasStaffMarker())) return false
  return !!(await currentCustomer(storeId))?.impersonatedBy
})

/** For account pages: the shopper, or a redirect to sign in that comes back here. */
export async function requireCustomer(
  storeId: string,
  returnTo: string,
): Promise<SignedInCustomer> {
  const me = await currentCustomer(storeId)
  if (!me) redirect(`/account/login?return_to=${encodeURIComponent(returnTo)}`)
  return me
}

/** Only same-site paths are followed after sign-in, never another origin. */
export function safeReturnTo(raw: unknown): string {
  return safeNextPath(raw)
}
