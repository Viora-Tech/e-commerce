'use server'

import 'server-only'

import { loadEnv } from '@commerce/config'
import {
  deliverLoginCode,
  requestLoginCode,
  returnLabel,
  revokeCustomerSession,
  verifyLoginCode,
  type WarrantyProblem,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { order, orderLine } from '@commerce/db'
import { and, eq, ne, sql } from 'drizzle-orm'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { returnsPageContent } from '@/data/returns-page'
import type { AftercareOwner } from './aftercare-owner'
import {
  type RequestResult,
  sendExchangeRequest,
  sendReturnRequest,
  sendWarrantyClaim,
} from './aftercare-submit'
import { currentCustomer } from './customer-session'
import { devOtpEnabled, rememberDevOtp } from './dev-otp'
import { clientIp, rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { maskEmail, RETURNS_ACCESS_MAX_AGE } from './returns-access'
import type { ReturnsKind } from './returns-choices'
import { clearReturnsCookie, returnsCookieOrder, setReturnsCookie } from './returns-session'
import { inStore } from './store-context'
import { contactMatches, orderNumberFrom } from './track-order'

/*
 * The public "Return or claim" page. Step 1 finds the order by its number and the phone or email
 * it was placed with (a wrong pair only ever says "not found") and emails a code to the order's
 * email, the same code and message the shop's sign-in sends. Step 2 checks it and keeps a
 * 30-minute cookie for that one order. A signed-in shopper who owns the order skips the code.
 */

const copy = returnsPageContent

export type FindState =
  | { status: 'idle' }
  | { status: keyof typeof copy.find.errors }
  | { status: 'sent'; sentTo: string; number: number; itemCount: number }

/** A few honest typos a minute; enough to stop anyone walking the order numbers. */
const FIND_IP_RULE = { limit: 10, windowMs: 60_000 }
const SEND_ORDER_RULE = { limit: 5, windowMs: 10 * 60 * 1000 }
const VERIFY_IP_RULE = { limit: 40, windowMs: 10 * 60 * 1000 }

async function orderRow(storeId: string, where: { id: string } | { number: number }) {
  return inStore(storeId, async (tx) => {
    const [o] = await tx
      .select({
        id: order.id,
        number: order.number,
        email: order.email,
        phone: order.phone,
        customerId: order.customerId,
      })
      .from(order)
      .where(
        and(
          'id' in where ? eq(order.id, where.id) : eq(order.number, where.number),
          ne(order.status, 'draft'),
        ),
      )
    return o ?? null
  })
}

/** Mints and emails a code for the order's email; the dev server prints it as sign-in does. */
async function emailCode(
  storeId: string,
  email: string,
): Promise<'too-soon' | 'no-email' | 'failed' | null> {
  const minted = await inStore(storeId, (tx) => requestLoginCode({ storeId, tx }, email))
  if (!minted.ok) return minted.reason === 'too_soon' ? 'too-soon' : 'no-email'
  const env = loadEnv(process.env)
  const sent = await inStore(storeId, async (tx) =>
    deliverLoginCode(
      { storeId, tx },
      { email: minted.email, code: minted.code },
      {
        registry: (await registriesForStore(tx, storeId)).notifications,
        settingsSecret: env.SETTINGS_SECRET,
      },
    ),
  )
  if (devOtpEnabled() || process.env.NODE_ENV !== 'production') {
    console.log(`[returns] code for ${minted.email}: ${minted.code}`)
    rememberDevOtp(storeId, minted.email, minted.code)
    return null
  }
  return sent === 0 ? 'failed' : null
}

/** Step 1: the order number and its phone or email. */
export async function findReturnsOrderAction(
  _state: FindState,
  form: FormData,
): Promise<FindState> {
  const storeId = await requestStoreId()
  const ip = clientIp(await headers())
  if (!(await rateLimited('returns-find:ip', ip, FIND_IP_RULE)).ok) return { status: 'limited' }
  const number = orderNumberFrom(String(form.get('number') ?? ''))
  const contact = String(form.get('contact') ?? '')
  if (number === null || !contact.trim()) return { status: 'not-found' }
  const o = await orderRow(storeId, { number })
  if (!o || !contactMatches(contact, o)) return { status: 'not-found' }

  const me = await currentCustomer(storeId)
  if (me && me.id === o.customerId) redirect(`/returns?order=${o.number}`)
  if (!o.email) return { status: 'no-email' }
  if (!(await rateLimited('returns-code-send:order', o.id, SEND_ORDER_RULE)).ok) {
    return { status: 'limited' }
  }
  const refused = await emailCode(storeId, o.email)
  if (refused) return { status: refused }
  await setReturnsCookie('pending', storeId, o.id)
  const itemCount = await inStore(storeId, async (tx) => {
    const [r] = await tx
      .select({ n: sql<number>`coalesce(sum(${orderLine.quantity}), 0)::int` })
      .from(orderLine)
      .where(eq(orderLine.orderId, o.id))
    return r?.n ?? 0
  })
  return { status: 'sent', sentTo: maskEmail(o.email), number: o.number, itemCount }
}

/** "Send a new code" on step 2, for the order the first code went to. */
export async function resendReturnsCodeAction(): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  const orderId = await returnsCookieOrder('pending', storeId)
  const o = orderId ? await orderRow(storeId, { id: orderId }) : null
  if (!o?.email) return { error: copy.code.errors.gone }
  if (!(await rateLimited('returns-code-send:order', o.id, SEND_ORDER_RULE)).ok) {
    return { error: copy.code.errors.limited }
  }
  const refused = await emailCode(storeId, o.email)
  if (refused) return { error: copy.find.errors[refused] }
}

/** Step 2: the code proves the inbox; the order opens for 30 minutes on this browser. */
export async function verifyReturnsCodeAction(code: string): Promise<{ error: string }> {
  const storeId = await requestStoreId()
  const ip = clientIp(await headers())
  if (!(await rateLimited('returns-code-verify:ip', ip, VERIFY_IP_RULE)).ok) {
    return { error: copy.code.errors.limited }
  }
  const orderId = await returnsCookieOrder('pending', storeId)
  const o = orderId ? await orderRow(storeId, { id: orderId }) : null
  if (!o?.email) return { error: copy.code.errors.gone }
  const email = o.email
  const checked = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const r = await verifyLoginCode(ctx, email, code, new Date(), RETURNS_ACCESS_MAX_AGE * 1000)
    // The code is the sign-in code: it opens this order, not an account session.
    if (r.ok) await revokeCustomerSession(ctx, r.token)
    return r
  })
  if (!checked.ok) return { error: copy.code.errors[checked.reason] }
  await setReturnsCookie('access', storeId, o.id)
  await clearReturnsCookie('pending')
  redirect('/returns')
}

/** "Use another order": forget the one this browser opened. */
export async function leaveReturnsOrderAction(): Promise<void> {
  await clearReturnsCookie('access')
  await clearReturnsCookie('pending')
  redirect('/returns')
}

export type ReturnsRequestInput = {
  orderNumber: number
  kind: ReturnsKind
  lines: { orderLineId: string; quantity: number }[]
  reason: string
  problem: WarrantyProblem | null
  variantId: string | null
  serialNumber: string
  note: string
  photos: string[]
  videoUrl: string | null
}

export type ReturnsSent = { ok: true; label: string; status: string } | { ok: false; error: string }

const sentOf = (r: RequestResult): ReturnsSent =>
  r.ok ? { ok: true, label: returnLabel(r.number), status: r.status } : r

/** Steps 3 to 5: send what the shopper picked, for the order this browser may act on. */
export async function sendReturnsRequestAction(input: ReturnsRequestInput): Promise<ReturnsSent> {
  const storeId = await requestStoreId()
  const me = await currentCustomer(storeId)
  const owner: AftercareOwner = {
    customerId: me?.id ?? null,
    orderId: await returnsCookieOrder('access', storeId),
  }
  if (!owner.customerId && !owner.orderId) return { ok: false, error: copy.errors.gone }
  const [first] = input.lines
  if (input.kind === 'refund') {
    return sentOf(
      await sendReturnRequest(storeId, owner, {
        orderNumber: input.orderNumber,
        lines: input.lines,
        reason: input.reason,
        note: input.note,
        photos: input.photos,
        videoUrl: input.videoUrl,
        preference: 'refund',
        exchange: [],
      }),
    )
  }
  if (!first) return { ok: false, error: copy.errors.generic }
  if (input.kind === 'exchange') {
    return sentOf(
      await sendExchangeRequest(
        storeId,
        owner,
        {
          orderNumber: input.orderNumber,
          orderLineId: first.orderLineId,
          quantity: 1,
          variantId: input.variantId ?? '',
          wantedPickup: 'courier',
          addressId: null,
          note: input.note,
        },
        copy.errors.noCustomer,
      ),
    )
  }
  if (!input.problem) return { ok: false, error: copy.what.errors.problem }
  return sentOf(
    await sendWarrantyClaim(
      storeId,
      owner,
      {
        orderNumber: input.orderNumber,
        orderLineId: first.orderLineId,
        problem: input.problem,
        note: input.note,
        photos: input.photos,
        videoUrl: input.videoUrl,
        serialNumber: input.serialNumber,
        wantedPickup: 'courier',
        addressId: null,
      },
      copy.errors.noCustomer,
    ),
  )
}
