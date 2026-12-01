/** SOURCE OF TRUTH: shipping rates on a draft order — WHAT: quotes the store's rates for a draft's lines to its address (abroad: the country zones' rates, "Calculated by courier" ones priced live through the courier app) / WHY: a draft to the USA offers the same ShipGlobal services and prices a checkout from the USA does */
import { product, variant } from '@commerce/db'
import { eq, inArray } from 'drizzle-orm'
import { checkoutCountry, isAbroad } from '../checkout/address-abroad'
import type { StoreContext } from '../context'
import type { CourierQuoting } from '../shipping/courier-calculated'
import { quoteProfileLines } from '../shipping/profiles-service'
import type { DraftShippingRate } from './draft-shipping-rate'
import { type DraftInput, resolveLines } from './drafts'

/** One rate "Add shipping" offers for the draft. */
export type DraftShippingOption = DraftShippingRate & { pricePaise: number }

export type DraftShippingQuote =
  /** The store has no shipping zones: staff type the charge. */
  | { kind: 'not_configured' }
  /** No rate covers the address; `courierUnavailable`: a courier rate did but gave no price. */
  | { kind: 'none'; courierUnavailable: boolean }
  | { kind: 'rates'; options: DraftShippingOption[] }

/**
 * The store's rates for the draft's lines going to `to`, priced the way checkout prices them
 * (`quoteProfileLines`: profiles, bands on `valuePaise`, weights). Abroad, a "Calculated by
 * courier" rate becomes one option per courier service, priced live (cached 15 minutes, as at
 * checkout); India's own couriers (Delivery options) are not asked. Cheapest first.
 */
export async function quoteDraftShipping(
  ctx: StoreContext,
  input: {
    lines: DraftInput['lines']
    /** The draft's subtotal after its discount: bands and "free above" read it. */
    valuePaise: number
    to: { countryCode?: string | null | undefined; pincode: string; stateCode: string }
  },
  courier?: CourierQuoting,
): Promise<DraftShippingQuote> {
  const resolved = await resolveLines(ctx, input.lines)
  const ids = [...new Set(resolved.map((l) => l.variantId))]
  if (ids.length === 0) return { kind: 'not_configured' }
  const rows = await ctx.tx
    .select({
      id: variant.id,
      productId: variant.productId,
      weightGrams: variant.weightGrams,
      requiresShipping: variant.requiresShipping,
      giftCard: product.isGiftCard,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(inArray(variant.id, ids))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const lines = resolved.flatMap((l) => {
    const v = byId.get(l.variantId)
    return v
      ? [
          {
            productId: v.productId,
            variantId: l.variantId,
            quantity: l.quantity,
            unitPricePaise: l.unitPricePaise,
            weightGrams: v.weightGrams,
            giftCard: l.giftCard || v.giftCard,
            requiresShipping: v.requiresShipping,
          },
        ]
      : []
  })
  const countryCode = checkoutCountry(input.to.countryCode)
  const { quote } = await quoteProfileLines(
    ctx.tx,
    lines,
    Math.max(0, input.valuePaise),
    {
      countryCode,
      pincode: input.to.pincode.trim(),
      stateCode: isAbroad(countryCode) ? null : input.to.stateCode,
    },
    courier,
  )
  if (quote.kind === 'not_configured') return quote
  if (quote.kind === 'no_rates') {
    return { kind: 'none', courierUnavailable: quote.courierUnavailable === true }
  }
  const options = quote.options
    .filter((o) => !o.local)
    .map((o) => ({
      rateId: o.rateId,
      name: o.name,
      zoneId: o.zoneId,
      zoneName: o.zoneName,
      minTransitDays: o.minTransitDays,
      maxTransitDays: o.maxTransitDays,
      courier: o.courier ?? null,
      pricePaise: o.pricePaise,
    }))
    .sort((a, b) => a.pricePaise - b.pricePaise)
  return options.length > 0
    ? { kind: 'rates', options }
    : { kind: 'none', courierUnavailable: false }
}
