import 'server-only'
import { createCart, getCart, setCartAttribution, setCartVisitor } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { after } from 'next/server'
import { readAttribution } from './attribution-cookie'
import { readCartId, writeCartId } from './cart-cookie'
import { discoveryVisitor, recordDiscoveryCartAdd } from './discovery-events'
import { requestMarketId } from './market-catalog'
import { noteAbAddToCart } from './rollout-ab'
import { inStore } from './store-context'

/**
 * Put something in the shopper's own cart, opening one when there is none: `add` runs in the
 * cart's transaction, so what it throws leaves the cart as it was. Then the cookie, the A/B arm
 * and Search & discovery hear of it. Shared by Add to cart and a quantity break's add.
 */
export async function addToOwnCart(
  storeId: string,
  variantIds: readonly string[],
  add: (
    ctx: { storeId: string; tx: StoreTx },
    cartId: string,
    /** The market this page is in: the cart keeps it, and its catalog decides what may go in. */
    marketId: string | null,
  ) => Promise<void>,
): Promise<string> {
  const existing = await readCartId()
  const attribution = await readAttribution()
  // The anonymous visitor id (analytics consent only): the order page counts its sessions.
  const visitorId = await discoveryVisitor(storeId)
  const marketId = await requestMarketId()
  const cartId = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    let id = existing
    const current = id ? await getCart(ctx, id) : null
    if (!id || current?.status !== 'open') {
      id = await createCart(ctx)
      await setCartAttribution(tx, id, attribution)
      await setCartVisitor(tx, id, visitorId)
    }
    await add(ctx, id, marketId)
    return id
  })
  if (cartId !== existing) await writeCartId(cartId)
  // A/B rollouts: the visitor's first add to cart counts for the arm they are in.
  await noteAbAddToCart(storeId)
  // Search & discovery: an add after a search result or recommendation click, after the response.
  if (visitorId) {
    after(async () => {
      for (const id of variantIds) await recordDiscoveryCartAdd(storeId, visitorId, id)
    })
  }
  return cartId
}
