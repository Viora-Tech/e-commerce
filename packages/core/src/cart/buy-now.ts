/** SOURCE OF TRUTH: Buy it now carts — WHAT: a fresh cart holding only the variant the shopper is buying now, carrying over what the shopper's own cart knows of them (tracking, attribution, visitor, customer, market) / WHY: Shopify's Buy it now checks out that item alone and leaves the shopper's cart as it was; adding to the real cart charged everything in it (8 Dec 2026) */
import { cart } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { Attribution } from '../marketing/attribution'
import { setCartAttribution, setCartVisitor } from '../marketing/sessions'
import { addToCart, createCart } from './cart'

export type BuyNowCartInput = {
  variantId: string
  quantity: number
  /** More lines bought with it (a Quantity breaks tier with a different size for each item). */
  more?: readonly { variantId: string; quantity: number }[] | undefined
  /** The storefront's market for this request (Markets › Catalogs decide what it sells). */
  marketId?: string | null | undefined
  /** The shopper's own cart (the `wc_cart` cookie), read only: never changed here. */
  fromCartId?: string | null | undefined
  /** The touch that brought the shopper (attribution cookie); wins over the cart's. */
  attribution?: Attribution | null | undefined
  /** The anonymous visitor id (analytics consent only). */
  visitorId?: string | null | undefined
}

/**
 * A new open cart with one line, `quantity` of `variantId` (and `more`, a tier's other lines). The shopper's own cart is only
 * read, for what the order should credit (the pixels' browser details and consent, the
 * marketing touch, the visitor, the signed-in customer). The same refusals as Add to cart
 * apply (sold out, not sold in this market, the cart limit); a pre-order alone in its cart is
 * never a mixed cart (#143).
 */
export async function createBuyNowCart(ctx: StoreContext, input: BuyNowCartInput): Promise<string> {
  const id = await createCart(ctx)
  if (input.fromCartId) {
    const [from] = await ctx.tx
      .select({
        tracking: cart.tracking,
        attribution: cart.attribution,
        visitorId: cart.visitorId,
        customerId: cart.customerId,
        countryCode: cart.countryCode,
      })
      .from(cart)
      .where(and(eq(cart.id, input.fromCartId), eq(cart.status, 'open')))
    if (from) await ctx.tx.update(cart).set(from).where(eq(cart.id, id))
  }
  await setCartAttribution(ctx.tx, id, input.attribution ?? null)
  await setCartVisitor(ctx.tx, id, input.visitorId ?? null)
  await addToCart(ctx, id, input.variantId, Math.max(1, Math.floor(input.quantity) || 1), {
    marketId: input.marketId,
  })
  for (const l of input.more ?? []) {
    await addToCart(ctx, id, l.variantId, l.quantity, { marketId: input.marketId })
  }
  return id
}
