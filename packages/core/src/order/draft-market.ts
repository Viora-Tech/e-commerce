/** SOURCE OF TRUTH: the market of a draft order — WHAT: the market a draft's shipping country falls in (the storefront's rule, `marketForCountry`), its display pricing, the lines its catalog does not sell, and the refusal when no market sells abroad there / WHY: a staff draft to the USA must sell under the same market rules as a checkout from the USA: charged in rupees at the product's price, shown in the market's currency, its catalog's products only */
import { address, market, marketRegion, order, orderLine, product, variant } from '@commerce/db'
import type { MarketPricing } from '@commerce/money'
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm'
import { isAbroad } from '../checkout/address-abroad'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { unsoldInMarket } from '../markets/catalog-storefront'
import { marketForCountry } from '../markets/client'
import { storeMarketPricing } from '../markets/rates'
import { CUSTOM_ITEM_HANDLE } from './custom-item'

export type DraftMarket = {
  /** The shipping country the market was picked by (`IN` with no address). */
  country: string
  /** The market selling there; null when none does. */
  market: { id: string; name: string; handle: string; currency: string; isPrimary: boolean } | null
  /** Its prices for display ("about $25.10"); null in rupees or with no rate yet. */
  pricing: MarketPricing | null
  /** True when the draft cannot be sold: an address abroad that no live market sells to. */
  blocked: boolean
  /** Catalogue variants on the draft its market's catalog does not sell. */
  unsoldVariantIds: string[]
}

/** No live market sells to the draft's country abroad. The message is shown as is. */
export class DraftNoMarket extends CommerceError {
  readonly country: string
  constructor(country: string, storeId?: string) {
    super(
      'DRAFT_NO_MARKET',
      `No market sells to ${countryName(country)}. Create one in Markets, then convert the draft.`,
      { storeId },
    )
    this.country = country
  }
}

/** A line the draft's market does not sell (its catalog leaves it out). Shown as is. */
export class DraftNotSoldInMarket extends CommerceError {
  readonly variantIds: string[]
  constructor(marketName: string, variantIds: string[], storeId?: string) {
    super(
      'DRAFT_NOT_SOLD_IN_MARKET',
      `Some products on this draft are not sold in ${marketName}. Remove them, or add them to its catalog.`,
      { storeId },
    )
    this.variantIds = variantIds
  }
}

/** Cash on delivery chosen for an address abroad. The message is shown as is. */
export class DraftCodAbroad extends CommerceError {
  constructor(storeId?: string) {
    super(
      'DRAFT_COD_ABROAD',
      'Cash on delivery is not offered for addresses outside India. Pick another payment method.',
      { storeId },
    )
  }
}

/** `US` → United States (English; the admin shows its own language). */
function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/** The store's markets with their countries, the primary first, then A–Z (the admin's order). */
async function storeMarkets(ctx: StoreContext) {
  const rows = await ctx.tx
    .select({
      id: market.id,
      name: market.name,
      handle: market.handle,
      currency: market.currency,
      isPrimary: market.isPrimary,
      enabled: market.enabled,
    })
    .from(market)
    .orderBy(desc(market.isPrimary), asc(market.name), asc(market.id))
  if (rows.length === 0) return []
  const regions = await ctx.tx
    .select({ marketId: marketRegion.marketId, code: marketRegion.countryCode })
    .from(marketRegion)
  return rows.map((m) => ({
    ...m,
    countries: regions.filter((r) => r.marketId === m.id).map((r) => r.code),
  }))
}

/**
 * The market a draft shipping to `countryCode` sells under, picked like the storefront picks a
 * shopper's (`marketForCountry`). Prices stay the rupee prices checkout charges; `pricing` only
 * shows them in the market's currency. India with no market rows (a store from before 0177)
 * is the home market and never blocked; abroad with no live market is blocked.
 */
export async function draftMarket(
  ctx: StoreContext,
  countryCode: string,
  variantIds: readonly string[] = [],
): Promise<DraftMarket> {
  const country = countryCode.trim().toUpperCase() || 'IN'
  const found = marketForCountry(await storeMarkets(ctx), country)
  if (!found) {
    return {
      country,
      market: null,
      pricing: null,
      blocked: isAbroad(country),
      unsoldVariantIds: [],
    }
  }
  const pricing = (await storeMarketPricing(ctx.tx)).get(found.id) ?? null
  return {
    country,
    market: {
      id: found.id,
      name: found.name,
      handle: found.handle,
      currency: found.currency,
      isPrimary: found.isPrimary,
    },
    pricing,
    blocked: false,
    unsoldVariantIds: await unsoldVariants(ctx, found.id, variantIds),
  }
}

/** The variants whose product the market's catalog leaves out; a custom item is never one. */
async function unsoldVariants(
  ctx: StoreContext,
  marketId: string,
  variantIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(variantIds)].filter(Boolean)
  if (ids.length === 0) return []
  const rows = await ctx.tx
    .select({ variantId: variant.id, productId: variant.productId })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(inArray(variant.id, ids), ne(product.handle, CUSTOM_ITEM_HANDLE)))
  const unsold = new Set(
    await unsoldInMarket(
      ctx.tx,
      marketId,
      rows.map((r) => r.productId),
    ),
  )
  return rows.filter((r) => unsold.has(r.productId)).map((r) => r.variantId)
}

/**
 * Refuse to place a staff draft that ships abroad where no market sells, with a product its
 * market's catalog does not sell, or on cash on delivery, as checkout would refuse the same cart. India is never
 * refused here (its rules are checked as before).
 */
export async function assertDraftSellable(
  ctx: StoreContext,
  orderId: string,
  countryCode: string | null | undefined,
  /** The method it is placed on: cash on delivery is never offered abroad, as at checkout. */
  paymentMethod?: string | null | undefined,
): Promise<void> {
  if (!isAbroad(countryCode)) return
  if (paymentMethod === 'cod') throw new DraftCodAbroad(ctx.storeId)
  const lines = await ctx.tx
    .select({ variantId: orderLine.variantId })
    .from(orderLine)
    .where(eq(orderLine.orderId, orderId))
  const found = await draftMarket(
    ctx,
    countryCode ?? 'IN',
    lines.map((l) => l.variantId),
  )
  if (found.blocked || !found.market) throw new DraftNoMarket(found.country, ctx.storeId)
  if (found.unsoldVariantIds.length > 0) {
    throw new DraftNotSoldInMarket(found.market.name, found.unsoldVariantIds, ctx.storeId)
  }
}

/** The country a draft ships to, from its saved shipping address (`IN` with none). */
export async function draftShipCountry(ctx: StoreContext, orderId: string): Promise<string> {
  const [row] = await ctx.tx
    .select({ shippingAddressId: order.shippingAddressId })
    .from(order)
    .where(eq(order.id, orderId))
  if (!row?.shippingAddressId) return 'IN'
  const [a] = await ctx.tx
    .select({ country: address.country })
    .from(address)
    .where(eq(address.id, row.shippingAddressId))
  return a?.country ?? 'IN'
}

/** `assertDraftSellable` for a saved draft, at the country of its saved shipping address. */
export async function assertDraftOrderSellable(
  ctx: StoreContext,
  orderId: string,
  paymentMethod?: string | null | undefined,
): Promise<void> {
  await assertDraftSellable(ctx, orderId, await draftShipCountry(ctx, orderId), paymentMethod)
}
