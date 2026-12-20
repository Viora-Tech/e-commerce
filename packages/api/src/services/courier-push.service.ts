/** SOURCE OF TRUTH: retryCourierPushForOrder — WHAT: sends one order to a courier's panel again after it refused (order push) / WHY: the order page's "Send again" needs the store's courier, settings and name, which the router does not read itself */
import {
  activeProviderById,
  isCourierInactive,
  parseShippingSettings,
  pushOrderTo,
  retryCourierOrder,
} from '@commerce/core'
import { type StoreTx, store } from '@commerce/db'
import type { ShippingRegistry } from '@commerce/shipping'
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'

export async function retryCourierPushForOrder(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  input: { orderId: string; provider: string },
): Promise<{ sent: boolean }> {
  const [s] = await tx
    .select({ shipping: store.shipping, name: store.name })
    .from(store)
    .where(eq(store.id, storeId))
  const settings = parseShippingSettings(s?.shipping)
  if (isCourierInactive(settings, input.provider)) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'That courier is switched off. Switch it on first.',
    })
  }
  const provider = activeProviderById(registry, settings, secret, input.provider)
  if (!provider) throw new ORPCError('BAD_REQUEST', { message: 'That courier is not connected' })
  // RapidShyp since 8 Dec 2026: nothing is sent in advance, booking creates its order. Checked
  // before the failed row goes, so the order page keeps showing what happened.
  if (!provider.pushOrder) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'This courier no longer gets orders in advance. Book the order from Ship instead.',
    })
  }
  const ctx = { storeId, tx }
  await retryCourierOrder(ctx, input.orderId, input.provider)
  const sent = await pushOrderTo(ctx, provider, input.orderId, settings, s?.name ?? '')
  return { sent: sent === true }
}
