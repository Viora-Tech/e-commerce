/** SOURCE OF TRUTH: cartDepositLaterPaise — WHAT: the part of a cart's pre-orders that is paid later, before the order exists / WHY: checkout must show the deposit `placeOrder` charges, so each line takes the same campaign, stock rule, price and deposit as there (`order/place-order-load.ts`, `place-order-create.ts`); `cart-deposit.test.ts` compares the two */
import { cart, cartLine, product, variant } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { applicableCampaign, freeStock } from '../cart/cart-room'
import type { StoreContext } from '../context'
import { preorderUnitPrice, soldOutInCartOutcome } from './campaigns'
import { computeDepositFromSettings } from './deposit'
import { resolvePreorderSettings } from './settings'

/** The balance left for later, in paise; 0 when the whole cart is paid now. */
export async function cartDepositLaterPaise(ctx: StoreContext, cartId: string): Promise<number> {
  const rows = await ctx.tx
    .select({
      p: product,
      marketId: cart.marketId,
      variantId: cartLine.variantId,
      override: variant.preorderOverride,
      trackInventory: variant.trackInventory,
      listPaise: variant.pricePaise,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      linePreorder: cartLine.preorder,
      lineCampaignId: cartLine.preorderCampaignId,
    })
    .from(cartLine)
    .innerJoin(cart, eq(cart.id, cartLine.cartId))
    .innerJoin(variant, eq(variant.id, cartLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .where(eq(cartLine.cartId, cartId))
  let laterPaise = 0
  for (const r of rows) {
    // A gift card is always paid in full.
    if (r.p.isGiftCard) continue
    const campaign = await applicableCampaign(ctx, r.p.preorderCampaignId, r.marketId)
    const settings = resolvePreorderSettings(r.p, r.override, campaign)
    if (!settings.enabled || settings.paymentMode === 'full') continue
    const listPaise = r.listPaise ?? r.unitPricePaise
    let unitPaise = listPaise
    if (campaign) {
      // Under a campaign a line is a pre-order if it went in as one, or sold out since.
      const outcome = soldOutInCartOutcome({
        wasPreorder: r.linePreorder,
        soldOut: r.trackInventory && (await freeStock(ctx, r.variantId, campaign)) < r.quantity,
        rule: campaign.soldOutInCart,
      })
      if (outcome !== 'preorder') continue
      unitPaise = preorderUnitPrice(listPaise, campaign)
    } else if (r.lineCampaignId) {
      // Its campaign no longer applies: back to the list price, never below what the line says.
      unitPaise = Math.max(listPaise, r.unitPricePaise)
    }
    laterPaise += computeDepositFromSettings(
      r.quantity * unitPaise,
      settings,
      r.quantity,
    ).balancePaise
  }
  return laterPaise
}
