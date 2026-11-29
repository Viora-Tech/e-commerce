'use server'

import 'server-only'

import type { ProductOfferAdd } from '@commerce/blocks/cart-upsell'
import { cartUpsellDrawerContent } from '@commerce/blocks/cart-upsell'
import {
  addPostPurchaseItem,
  offerAddLines,
  PostPurchaseRefused,
  recordCartUpsellEvents,
} from '@commerce/core'
import { logger } from '@commerce/observability/logging'
import { revalidatePath } from 'next/cache'
import { addLineAction } from './cart-actions'
import { readCartId } from './cart-cookie'
import { requestCartDrawer } from './cart-upsell-request'
import { accessibleOrderId } from './order-access'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/**
 * Server actions for the Cart drawer & upsells app's offers outside the drawer: the product
 * page's "Add all" (frequently bought together) and quantity break Add, and the order page's
 * one-tap post-purchase add. The browser sends ids only; the offer is read again from the live
 * drawer and every price is the server's.
 */

const copy = cartUpsellDrawerContent

/** Add a product page offer to the cart; resolves with an error message, or null when added. */
export async function addOfferAction(req: ProductOfferAdd): Promise<string | null> {
  const storeId = await requestStoreId()
  const drawer = await requestCartDrawer(storeId)
  if (!drawer) return copy.offers.failed
  const lines = await inStore(storeId, (tx) => offerAddLines({ storeId, tx }, drawer.config, req))
  if (!lines) return copy.offers.failed
  for (const l of lines) {
    try {
      const r = await addLineAction(l.variantId, l.quantity)
      if (r?.error) return r.error
    } catch {
      return copy.offers.failed
    }
  }
  const cartId = await readCartId()
  if (cartId && !drawer.preview) {
    await inStore(storeId, (tx) =>
      recordCartUpsellEvents(
        tx,
        storeId,
        lines.map((l) => ({
          kind: 'add' as const,
          source: req.kind,
          drawerId: drawer.drawerId,
          arm: drawer.arm,
          cartId,
          productId: l.productId,
          variantId: l.variantId,
          quantity: l.quantity,
          amountPaise: l.unitPricePaise * l.quantity,
        })),
      ),
    ).catch(() => undefined)
  }
  return null
}

/**
 * The order page's post-purchase offer: add one unit of `variantId` to the order. Only the
 * order's owner or a holder of its view token may; the core re-checks the order under its lock.
 * Resolves with the new order total, or null when it could not be added (the order is unchanged).
 */
export async function postPurchaseAddAction(
  orderNumber: number,
  token: string | null,
  variantId: string,
): Promise<number | null> {
  const storeId = await requestStoreId()
  const orderId = await accessibleOrderId(storeId, orderNumber, token)
  const drawer = await requestCartDrawer(storeId)
  if (!orderId || !drawer || drawer.preview) return null
  try {
    const r = await inStore(storeId, (tx) =>
      addPostPurchaseItem({ storeId, tx }, drawer.config.postPurchase, {
        orderId,
        variantId,
        drawerId: drawer.drawerId,
        arm: drawer.arm,
      }),
    )
    revalidatePath(`/checkout/thank-you/${orderNumber}`)
    return r.totalPaise
  } catch (err) {
    if (!(err instanceof PostPurchaseRefused)) {
      logger.warn('post-purchase add failed', { storeId, error: err })
    }
    return null
  }
}
