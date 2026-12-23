/** SOURCE OF TRUTH: cart re-pricing — WHAT: bring each cart line to its live price (the variant's, or its pre-order campaign's), keeping the old price when it went up (a sale or campaign ended) so the cart and checkout can say so / WHY: owner decision 24 Nov 2026, a cart kept a sale price after the sale ended; the cart, the discount, GST and placeOrder all read the line's price */
import { cart, cartLine, product, sellableStock, variant } from '@commerce/db'
import { and, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { campaignLinesNow } from '../preorder/cart-line-terms'
import { priceDealExtras } from '../quantity-breaks/extras-cart'

/**
 * Re-price the cart's lines at the live price. A price that went up keeps what the line was
 * added at in `sale_ended_from_paise` (the first one, if it rose twice); a price back at or
 * below what the line was added at clears it.
 */
export async function repriceCartLines(
  ctx: StoreContext,
  cartId: string,
  /** placeOrder's discount code and contact, so a deal a code displaces gives no extras. */
  extras: Parameters<typeof priceDealExtras>[2] = {},
): Promise<void> {
  await ctx.tx
    .update(cartLine)
    .set({
      unitPricePaise: sql`${variant.pricePaise}`,
      saleEndedFromPaise: sql`case
        when ${variant.pricePaise} > coalesce(${cartLine.saleEndedFromPaise}, ${cartLine.unitPricePaise})
        then coalesce(${cartLine.saleEndedFromPaise}, ${cartLine.unitPricePaise}) end`,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(
        eq(cartLine.cartId, cartId),
        eq(variant.id, cartLine.variantId),
        isNull(cartLine.preorderCampaignId),
        isNull(product.preorderCampaignId),
        // A deal's gift or add-on is priced by the deal (`priceDealExtras` below).
        isNull(cartLine.dealExtra),
        isNotNull(variant.pricePaise),
        ne(cartLine.unitPricePaise, variant.pricePaise),
      ),
    )
  await repriceCampaignLines(ctx, cartId)
  // Quantity breaks gifts and add-ons: their price, or their leaving, decided on the server.
  await priceDealExtras(ctx, cartId, extras)
}

/**
 * The lines a pre-order campaign prices, or did when they went in: paused, changed, moved to
 * another market or sold out since, they take the price `placeOrder` charges (`campaignLinesNow`).
 */
async function repriceCampaignLines(ctx: StoreContext, cartId: string): Promise<void> {
  const rows = await ctx.tx
    .select({
      id: cartLine.id,
      marketId: cart.marketId,
      variantId: cartLine.variantId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      saleEndedFromPaise: cartLine.saleEndedFromPaise,
      linePreorder: cartLine.preorder,
      lineCampaignId: cartLine.preorderCampaignId,
      productCampaignId: product.preorderCampaignId,
      variantPricePaise: variant.pricePaise,
      trackInventory: variant.trackInventory,
      giftCard: product.isGiftCard,
      onHand: sellableStock.onHand,
      reserved: sellableStock.reserved,
      preorderOverride: variant.preorderOverride,
      preorderOwn: product.preorderOwn,
      preorderEnabled: product.preorderEnabled,
      preorderShipDate: product.preorderShipDate,
      preorderShipsInDays: product.preorderShipsInDays,
      preorderLimit: product.preorderLimit,
      preorderButtonLabel: product.preorderButtonLabel,
      preorderPaymentMode: product.preorderPaymentMode,
      preorderDepositPaise: product.preorderDepositPaise,
      preorderDepositPercent: product.preorderDepositPercent,
    })
    .from(cartLine)
    .innerJoin(cart, eq(cart.id, cartLine.cartId))
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(
      and(
        eq(cartLine.cartId, cartId),
        isNotNull(variant.pricePaise),
        or(isNotNull(cartLine.preorderCampaignId), isNotNull(product.preorderCampaignId)),
        isNull(cartLine.dealExtra),
      ),
    )
  const marketId = rows[0]?.marketId ?? null
  const terms = await campaignLinesNow(ctx, marketId, rows)
  for (const [i, r] of rows.entries()) {
    const t = terms[i]
    if (!t) continue
    // Added outside any campaign and not under one now: the live list price, as above.
    const now = t.campaign || r.lineCampaignId ? t.unitPricePaise : r.variantPricePaise
    if (now === null || now === r.unitPricePaise) continue
    const addedAt = r.saleEndedFromPaise ?? r.unitPricePaise
    await ctx.tx
      .update(cartLine)
      .set({ unitPricePaise: now, saleEndedFromPaise: now > addedAt ? addedAt : null })
      // Added again meanwhile at another price: that one is newer.
      .where(and(eq(cartLine.id, r.id), eq(cartLine.unitPricePaise, r.unitPricePaise)))
  }
}
