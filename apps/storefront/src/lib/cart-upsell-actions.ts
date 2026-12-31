'use server'

import 'server-only'

import type { DrawerAddSource, DrawerData } from '@commerce/blocks/cart-upsell'
import {
  addToCart,
  cartUpsellView,
  getCart,
  recordCartUpsellEvents,
  setLineQuantity,
} from '@commerce/core'
import { ratingSummaries, reviewsState } from '@commerce/plugin-reviews/server'
import { revalidatePath } from 'next/cache'
import { addLineAction } from './cart-actions'
import { readCartId } from './cart-cookie'
import { syncAutoGift } from './cart-upsell-gift'
import { requestCartDrawer } from './cart-upsell-request'
import { currentCustomer } from './customer-session'
import { editorSampleCart } from './editor-sample-cart'
import { requestMarketId } from './market-catalog'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/**
 * Server actions for the Cart drawer & upsells app's drawer. The store comes from the request's
 * hostname, the cart from the httpOnly cookie and the drawer version from the request
 * (`requestCartDrawer`), never from the browser; the browser sends only line and variant ids,
 * and every amount is worked out here (`cartUpsellView`).
 */

/**
 * The drawer for the shopper's cart (in the theme editor's canvas, sample lines in place of an
 * empty one); null when the app is not live on this store.
 */
export async function cartUpsellDrawerAction(): Promise<DrawerData | null> {
  const storeId = await requestStoreId()
  const drawer = await requestCartDrawer(storeId)
  if (!drawer) return null
  const cartId = await readCartId()
  // A signed-in shopper's own discounts (segments, one per customer) show in the drawer too.
  const me = await currentCustomer(storeId)
  const sample = await editorSampleCart(storeId)
  const marketId = await requestMarketId()
  const read = () => readDrawer(storeId, drawer, cartId, me?.email, sample, marketId)
  const data = await read()
  // Automatic gift: a reached gift tier's gift goes in (and a lost one's comes out), then the
  // drawer is read again. Never for the preview link's draft or the theme editor's sample.
  if (drawer.preview || sample || !cartId) return data
  const synced = await syncAutoGift(drawer.config, data, (v) => cartUpsellAddAction(v, 'gift'))
  return synced ? read() : data
}

/** The drawer data for a cart, with the upsell cards' stars. */
async function readDrawer(
  storeId: string,
  drawer: NonNullable<Awaited<ReturnType<typeof requestCartDrawer>>>,
  cartId: string | null,
  email: string | null | undefined,
  sample: Awaited<ReturnType<typeof editorSampleCart>>,
  marketId: string | null,
): Promise<DrawerData> {
  return inStore(storeId, async (tx) => {
    // The preview link's draft draws its bar from its own tiers (display only).
    const data = await cartUpsellView(
      { storeId, tx },
      drawer.config,
      cartId,
      { email },
      drawer.preview,
      sample,
      marketId,
    )
    if (!drawer.config.upsells.showRating || data.upsells.length === 0) return data
    // Stars on the upsell cards: the Reviews app's published reviews, when it is installed.
    if (!(await reviewsState(tx, storeId)).installed) return data
    const ratings = await ratingSummaries(
      tx,
      data.upsells.map((u) => u.productId),
    )
    return {
      ...data,
      upsells: data.upsells.map((u) => {
        const r = ratings.get(u.productId)
        return { ...u, rating: r && r.count > 0 ? { value: r.rating, count: r.count } : null }
      }),
    }
  })
}

/**
 * Add from the drawer (an upsell card, a reached gift, a ticked add-on), recorded for the
 * analytics with the version the shopper sees and what the line cost when added.
 */
export async function cartUpsellAddAction(
  variantId: string,
  source: DrawerAddSource,
): Promise<{ error: string } | undefined> {
  const result = await addLineAction(variantId, 1)
  const storeId = await requestStoreId()
  const drawer = await requestCartDrawer(storeId)
  const cartId = await readCartId()
  if (!drawer || drawer.preview || !cartId) return result
  await inStore(storeId, async (tx) => {
    const cart = await getCart({ storeId, tx }, cartId)
    const line = cart?.lines.find((l) => l.variantId === variantId)
    if (!line) return
    await recordCartUpsellEvents(tx, storeId, [
      {
        kind: 'add',
        source,
        drawerId: drawer.drawerId,
        arm: drawer.arm,
        cartId,
        productId: line.productId,
        variantId,
        quantity: 1,
        amountPaise: line.unitPricePaise,
      },
    ])
  }).catch(() => undefined)
  return result
}

/** A drawer open, or the upsell cards seen in it, for the analytics (never for a preview). */
export async function cartUpsellSeenAction(kind: 'drawer_open' | 'upsell_view'): Promise<void> {
  const storeId = await requestStoreId()
  const drawer = await requestCartDrawer(storeId)
  if (!drawer || drawer.preview) return
  const cartId = await readCartId()
  await inStore(storeId, (tx) =>
    recordCartUpsellEvents(tx, storeId, [
      { kind, drawerId: drawer.drawerId, arm: drawer.arm, cartId },
    ]),
  ).catch(() => undefined)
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
