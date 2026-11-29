'use server'

import 'server-only'

import type { DrawerData } from '@commerce/blocks/cart-upsell'
import { addToCart, cartUpsellView, getCart, liveCartDrawer, setLineQuantity } from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { readCartId } from './cart-cookie'
import { currentCustomer } from './customer-session'
import { requestMarketId } from './market-catalog'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/**
 * Server actions for the Cart drawer & upsells app's drawer. The store comes from the request's
 * hostname and the cart from the httpOnly cookie, never from the browser; the browser sends
 * only line and variant ids, and every amount is worked out here (`cartUpsellView`).
 */

/** The drawer for the shopper's cart; null when the app is not live on this store. */
export async function cartUpsellDrawerAction(): Promise<DrawerData | null> {
  const storeId = await requestStoreId()
  const cartId = await readCartId()
  // A signed-in shopper's own discounts (segments, one per customer) show in the drawer too.
  const me = await currentCustomer(storeId)
  return inStore(storeId, async (tx) => {
    const config = await liveCartDrawer(tx, storeId)
    if (!config) return null
    return cartUpsellView({ storeId, tx }, config, cartId, { email: me?.email })
  })
}

/**
 * Switch a line to another variant of the same product, keeping its quantity. One transaction:
 * when the new variant cannot take the quantity (stock, cart limit), nothing changes.
 */
export async function swapLineVariantAction(
  lineId: string,
  variantId: string,
): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  const cartId = await readCartId()
  if (!cartId) return { error: 'no_cart' }
  const marketId = await requestMarketId()
  try {
    await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const cart = await getCart(ctx, cartId)
      const line = cart?.lines.find((l) => l.id === lineId)
      if (cart?.status !== 'open' || !line) throw new Error('line_not_found')
      await setLineQuantity(ctx, cartId, lineId, 0)
      await addToCart(ctx, cartId, variantId, line.quantity, { marketId })
      const after = await getCart(ctx, cartId)
      const added = after?.lines.find((l) => l.variantId === variantId)
      // Only another variant of the same product: anything else is not a switch.
      if (!added || added.productId !== line.productId) throw new Error('not_same_product')
    })
  } catch {
    return { error: 'unavailable' }
  }
  revalidatePath('/cart')
  revalidatePath('/', 'layout')
  return undefined
}
