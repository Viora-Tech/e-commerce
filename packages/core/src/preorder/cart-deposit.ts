/** SOURCE OF TRUTH: cartDepositLaterPaise — WHAT: the part of a cart's pre-orders that is paid later, before the order exists / WHY: checkout must show the deposit `placeOrder` charges, so each line takes the same campaign, stock rule, price (`cart-line-terms.ts`) and deposit as there; `cart-deposit.test.ts` compares the two */
import { cart, cartLine, product, sellableStock, variant } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { campaignLinesNow } from './cart-line-terms'
import { computeDepositFromSettings } from './deposit'

/** The balance left for later, in paise; 0 when the whole cart is paid now. */
export async function cartDepositLaterPaise(ctx: StoreContext, cartId: string): Promise<number> {
  const rows = await ctx.tx
    .select({
      p: product,
      marketId: cart.marketId,
      variantId: cartLine.variantId,
      preorderOverride: variant.preorderOverride,
      trackInventory: variant.trackInventory,
      variantPricePaise: variant.pricePaise,
      onHand: sellableStock.onHand,
      reserved: sellableStock.reserved,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      saleEndedFromPaise: cartLine.saleEndedFromPaise,
      linePreorder: cartLine.preorder,
      lineCampaignId: cartLine.preorderCampaignId,
    })
    .from(cartLine)
    .innerJoin(cart, eq(cart.id, cartLine.cartId))
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(eq(cartLine.cartId, cartId))
  const lines = rows.map(({ p, ...r }) => ({
    ...p,
    ...r,
    productCampaignId: p.preorderCampaignId,
    giftCard: p.isGiftCard,
  }))
  const terms = await campaignLinesNow(ctx, rows[0]?.marketId ?? null, lines)
  let laterPaise = 0
  for (const [i, r] of lines.entries()) {
    const t = terms[i]
    // A gift card is always paid in full.
    if (!t?.settings.enabled || r.giftCard) continue
    laterPaise += computeDepositFromSettings(
      r.quantity * t.unitPricePaise,
      t.settings,
      r.quantity,
    ).balancePaise
  }
  return laterPaise
}
