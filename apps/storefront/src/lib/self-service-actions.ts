'use server'

import 'server-only'

import { settingsSecret } from '@commerce/config'
import {
  CommerceError,
  cancelOrderByShopper,
  changeOrderAddressByShopper,
  InvalidOrderContact,
  SelfServiceRefused,
  SHOPPER_CANCEL_REASONS,
  type ShopperCancelReason,
  verifyOrderViewToken,
} from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { selfServiceContent } from '@/data/order-self-service'
import { type AftercareOwner, ownedOrder, tooManyRequests } from './aftercare-owner'
import { currentCustomer } from './customer-session'
import { nudgeOutbox } from './outbox'
import { requestStoreId } from './request-store'
import { returnsCookieOrder } from './returns-session'
import { inStore } from './store-context'

/*
 * The order page's "Cancel order" and "Change address" (`order/shopper-self-service.ts`). Who
 * may act: the signed-in shopper who owns the order, or a guest holding the order's signed view
 * token (the order status page) or the "Return or claim" cookie for it. Never an id the form
 * sent. Every guard is checked again on the server; the button only says what was true when the
 * page loaded.
 */

const errors = selfServiceContent.errors

export type CancelResult =
  | { ok: true; kind: 'cancelled' | 'requested' }
  | { ok: false; error: string }
export type AddressResult = { ok: true } | { ok: false; errors: Record<string, string> }

/** The signed-in shopper, and the one order a token or cookie proves; null when neither. */
async function ownerFor(storeId: string, viewToken: string | null): Promise<AftercareOwner | null> {
  const me = await currentCustomer(storeId)
  const verified = viewToken ? verifyOrderViewToken(viewToken, settingsSecret()) : null
  const orderId = verified?.ok ? verified.orderId : await returnsCookieOrder('access', storeId)
  if (!me && !orderId) return null
  return { customerId: me?.id ?? null, orderId }
}

const message = (err: unknown): string =>
  err instanceof CommerceError ? err.message : errors.generic

const refreshOrderPages = (orderNumber: number) => {
  revalidatePath(`/account/orders/${orderNumber}`)
  revalidatePath(`/checkout/thank-you/${orderNumber}`)
}

/** "Cancel order": cancelled now (unpaid, cash on delivery) or asked of staff (paid). */
export async function shopperCancelAction(
  orderNumber: number,
  input: { reason: string; note: string },
  viewToken: string | null,
): Promise<CancelResult> {
  const storeId = await requestStoreId()
  const owner = await ownerFor(storeId, viewToken)
  if (!owner) return { ok: false, error: errors.gone }
  if (await tooManyRequests(owner)) return { ok: false, error: errors.rateLimited }
  const reason = (SHOPPER_CANCEL_REASONS as readonly string[]).includes(input.reason)
    ? (input.reason as ShopperCancelReason)
    : null
  if (!reason) return { ok: false, error: errors.reason }
  try {
    const result = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await ownedOrder(ctx, owner, orderNumber)
      if (!found) return null
      return cancelOrderByShopper(ctx, {
        orderId: found.id,
        reason,
        note: input.note.slice(0, 500),
      })
    })
    if (!result) return { ok: false, error: errors.gone }
    await nudgeOutbox(storeId)
    refreshOrderPages(orderNumber)
    return { ok: true, kind: result.kind }
  } catch (err) {
    return { ok: false, error: message(err) }
  }
}

/** "Change address": the same price and tax, or a plain refusal. */
export async function shopperAddressAction(
  orderNumber: number,
  input: Record<string, unknown>,
  viewToken: string | null,
): Promise<AddressResult> {
  const storeId = await requestStoreId()
  const owner = await ownerFor(storeId, viewToken)
  if (!owner) return { ok: false, errors: { form: errors.gone } }
  if (await tooManyRequests(owner)) return { ok: false, errors: { form: errors.rateLimited } }
  const text = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  try {
    const result = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const found = await ownedOrder(ctx, owner, orderNumber)
      if (!found) return null
      return changeOrderAddressByShopper(ctx, {
        orderId: found.id,
        name: text('name'),
        phone: text('phone'),
        line1: text('line1'),
        line2: text('line2') || null,
        city: text('city'),
        stateCode: text('stateCode'),
        pincode: text('pincode'),
      })
    })
    if (!result) return { ok: false, errors: { form: errors.gone } }
    await nudgeOutbox(storeId)
    refreshOrderPages(orderNumber)
    return { ok: true }
  } catch (err) {
    if (err instanceof InvalidOrderContact) return { ok: false, errors: err.errors }
    if (err instanceof SelfServiceRefused && Object.keys(err.fields).length > 0) {
      return { ok: false, errors: err.fields }
    }
    return { ok: false, errors: { form: message(err) } }
  }
}
