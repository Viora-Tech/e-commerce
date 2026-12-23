/** SOURCE OF TRUTH: placeOrder's first step — WHAT: loadCart (the open cart, its lines as they sell now, pre-order campaigns and their stock) and the mixed-cart rule / WHY: split out of place-order.ts by step (#973) */
import { cart, cartLine, product, sellableStock, variant } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { repriceCartLines } from '../cart/reprice'
import { effectiveGstRatePercent, effectiveHsCode } from '../catalog/effective-tax'
import { isAbroad } from '../checkout/address-abroad'
import {
  CartEmpty,
  CartNotOpen,
  NotSoldInMarket,
  PreorderMixedCart,
  PriceNotSet,
  VariantHidden,
} from '../errors'
import { unitCostSql } from '../inventory/bundle-cost'
import { unsoldInMarket } from '../markets/catalog-storefront'
import { campaignNoteSource, mixedCartVerdict } from '../preorder/campaigns'
import { type CartLineTerms, campaignLinesNow } from '../preorder/cart-line-terms'
import type { WorkflowStep } from '../workflow/run'
import { checkGiftCardRules } from './place-order-rules'
import type { Line, PlaceOrderInput, State } from './place-order-types'

/** The Indian state an order goes to; null abroad, where `stateCode` holds the region. */
export const buyerStateOf = (co: PlaceOrderInput['checkout']): string | null =>
  co && !isAbroad(co.address.countryCode) ? co.address.stateCode : null

export const loadCart: WorkflowStep<State> = {
  name: 'loadCart',
  async run({ ctx, input }) {
    const [c] = await ctx.tx.select().from(cart).where(eq(cart.id, input.cartId))
    if (c?.status !== 'open') throw new CartNotOpen(input.cartId, ctx.storeId)
    // The live price, never the one a line was added at (a sale that ended since): the
    // discount, GST and shipping below read the cart lines too.
    // A code that takes a deal's place takes its free gift and add-on prices too.
    await repriceCartLines(ctx, input.cartId, {
      code: input.discountCode === undefined ? c.discountCode : input.discountCode,
      shopper: {
        email: input.checkout?.email,
        phone: input.checkout?.phone,
        stateCode: buyerStateOf(input.checkout),
      },
    })
    const rows = await ctx.tx
      .select({
        variantId: cartLine.variantId,
        productId: product.id,
        linePreorder: cartLine.preorder,
        lineCampaignId: cartLine.preorderCampaignId,
        productCampaignId: product.preorderCampaignId,
        preorderOwn: product.preorderOwn,
        trackInventory: variant.trackInventory,
        onHand: sellableStock.onHand,
        reserved: sellableStock.reserved,
        quantity: cartLine.quantity,
        unitPricePaise: cartLine.unitPricePaise,
        saleEndedFromPaise: cartLine.saleEndedFromPaise,
        dealExtra: cartLine.dealExtra,
        variantPricePaise: variant.pricePaise,
        hiddenOnStore: variant.hiddenOnStore,
        title: product.title,
        variantTitle: variant.title,
        gstRatePercent: effectiveGstRatePercent,
        taxable: variant.taxable,
        hsCode: effectiveHsCode,
        giftCard: product.isGiftCard,
        requiresShipping: variant.requiresShipping,
        weightGrams: variant.weightGrams,
        // A bundle with no own cost costs its components (inventory/bundle-cost.ts).
        costPaise: unitCostSql(variant.id),
        launchAt: product.launchAt,
        preorderOverride: variant.preorderOverride,
        preorderEnabled: product.preorderEnabled,
        preorderShipDate: product.preorderShipDate,
        preorderShipsInDays: product.preorderShipsInDays,
        preorderLimit: product.preorderLimit,
        preorderButtonLabel: product.preorderButtonLabel,
        preorderNote: product.preorderNote,
        preorderPaymentMode: product.preorderPaymentMode,
        preorderDepositPaise: product.preorderDepositPaise,
        preorderDepositPercent: product.preorderDepositPercent,
      })
      .from(cartLine)
      .innerJoin(variant, eq(variant.id, cartLine.variantId))
      .innerJoin(product, eq(product.id, variant.productId))
      .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
      .where(eq(cartLine.cartId, input.cartId))
    if (rows.length === 0) throw new CartEmpty(input.cartId, ctx.storeId)
    // The cart snapshots the price, but a price withdrawn since (#913) stops the order.
    const unpriced = rows.find((r) => r.variantPricePaise == null)
    if (unpriced) throw new PriceNotSet(unpriced.variantId, ctx.storeId)
    // Hidden after it went into the cart (#934): the shopper can no longer buy it.
    const hidden = rows.find((r) => r.hiddenOnStore)
    if (hidden) throw new VariantHidden(hidden.variantId, ctx.storeId)
    // The cart's market sells from a catalog that leaves it out (Markets › Catalogs).
    const unsold = new Set(
      await unsoldInMarket(
        ctx.tx,
        c.marketId,
        rows.map((r) => r.productId),
      ),
    )
    const outside = rows.find((r) => unsold.has(r.productId))
    if (outside) throw new NotSoldInMarket(outside.variantId, ctx.storeId)
    // Campaign rules re-checked here whatever the cart showed (#143), by the rules the cart and
    // checkout price it with (`preorder/cart-line-terms.ts`).
    const terms = await campaignLinesNow(ctx, c.marketId, rows)
    const sold = rows.map((r, i) => ({ r, ...(terms[i] as CartLineTerms) }))
    const lines: Line[] = sold.map(({ r, campaign, settings, unitPricePaise }) => ({
      variantId: r.variantId,
      productId: r.productId,
      quantity: r.quantity,
      unitPricePaise,
      title: r.title,
      variantTitle: r.variantTitle,
      gstRatePercent: r.gstRatePercent,
      taxable: r.taxable,
      hsCode: r.hsCode,
      giftCard: r.giftCard,
      requiresShipping: r.requiresShipping,
      weightGrams: r.weightGrams,
      costPaise: r.costPaise,
      launchAt: r.launchAt,
      preorder: settings,
      preorderNote: campaignNoteSource({
        productNote: r.preorderNote,
        own: r.preorderOwn,
        campaign,
        place: 'order',
      }),
      preorderCampaign: campaign,
      dealExtra: r.dealExtra,
    }))
    checkGiftCardRules(lines, input, ctx.storeId)
    // Mixed carts (#143): a campaign that keeps its pre-orders apart refuses the order.
    const verdict = mixedCartOf(lines)
    if (verdict.kind === 'blocked') {
      throw new PreorderMixedCart(verdict.message, verdict.campaignName, ctx.storeId)
    }
    return {
      lines,
      cartDiscountCode: c.discountCode,
      cartAttribution: c.attribution ?? null,
      cartVisitorId: c.visitorId ?? null,
      cartTracking: c.tracking ?? null,
      cartMarketId: c.marketId ?? null,
    }
  },
}

/** The mixed-cart rule over the order's lines as they sell now. */
export const mixedCartOf = (lines: readonly Line[]) =>
  mixedCartVerdict(
    lines.map((l) => ({
      preorder: l.preorder.enabled,
      giftCard: l.giftCard,
      mixedCart: l.preorder.enabled ? (l.preorderCampaign?.mixedCart ?? null) : null,
      blockMessage: l.preorderCampaign?.content.blockMessage ?? null,
      campaignName: l.preorderCampaign?.name ?? null,
    })),
  )
