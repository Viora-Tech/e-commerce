import 'server-only'

import { settingsSecret } from '@commerce/config'
import { cookies, headers } from 'next/headers'
import {
  RETURNS_ACCESS_COOKIE,
  RETURNS_ACCESS_MAX_AGE,
  RETURNS_PENDING_COOKIE,
  RETURNS_PENDING_MAX_AGE,
  returnsToken,
  returnsTokenOrder,
} from './returns-access'

/*
 * Reading and writing the "Return or claim" cookies (see `returns-access.ts`). Writes only work
 * in server actions and route handlers, as with every cookie in Next.
 */

type Kind = 'access' | 'pending'

const NAMES: Record<Kind, { name: string; maxAge: number }> = {
  access: { name: RETURNS_ACCESS_COOKIE, maxAge: RETURNS_ACCESS_MAX_AGE },
  pending: { name: RETURNS_PENDING_COOKIE, maxAge: RETURNS_PENDING_MAX_AGE },
}

/** The order this browser proved it may return, or null. */
export async function returnsCookieOrder(kind: Kind, storeId: string): Promise<string | null> {
  const raw = (await cookies()).get(NAMES[kind].name)?.value
  return returnsTokenOrder(kind, storeId, raw, settingsSecret())
}

/** Keep the proof for `orderId`, httpOnly and short-lived. */
export async function setReturnsCookie(kind: Kind, storeId: string, orderId: string) {
  const secure = (await headers()).get('x-forwarded-proto') === 'https'
  ;(await cookies()).set(NAMES[kind].name, returnsToken(kind, storeId, orderId, settingsSecret()), {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: NAMES[kind].maxAge,
  })
}

export async function clearReturnsCookie(kind: Kind) {
  ;(await cookies()).delete(NAMES[kind].name)
}
