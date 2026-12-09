/** SOURCE OF TRUTH: EMI & offers app — WHICH discounts the product page's Offers tab may show, and what the Offers card is handed. */
import type { EmiDealDiscount, EmiDeals } from '@commerce/blocks'

/*
 * Pure (no database, no zod): the storefront reads the rows and calls these. The privacy rule
 * lives here: a code shows only when the merchant picked it in the app (`codeIds`); a code is
 * never shown because it exists. Automatic discounts need no picking (shoppers get them anyway).
 */

/** The slice of a `discount` row the Offers tab looks at; the database row satisfies it. */
export type DealDiscountRow = {
  id: string
  kind: 'code' | 'automatic'
  code: string | null
  type: string
  method: 'percent' | 'fixed' | 'free_shipping'
  value: number
  appliesTo: 'all' | 'products' | 'collections'
  appliesToIds: string[]
  productValues?: Record<string, number> | null | undefined
  minSubtotalPaise: number | null
  minQuantity: number | null
  goalBelow?: number | null | undefined
  customerEligibility: string
  usageLimit: number | null
  usedCount: number
  startsAt: Date | null
  endsAt: Date | null
  status: string
  /** An app's own discount (Cart drawer tiers); never listed as a store offer. */
  managedBy?: string | null | undefined
}

/** Discount types a shopper can read as one line: amount off products, the order, or shipping. */
const SIMPLE_TYPES: ReadonlySet<string> = new Set(['products', 'order', 'shipping'])

/** Whether the discount works right now for anyone: on, started, not ended, uses left. */
function live(d: DealDiscountRow, now: Date): boolean {
  if (d.status !== 'active') return false
  if (d.startsAt && now < d.startsAt) return false
  if (d.endsAt && now > d.endsAt) return false
  return d.usageLimit === null || d.usedCount < d.usageLimit
}

/** Whether the discount reaches this product (all, the product itself, or one of its collections). */
function reaches(d: DealDiscountRow, productId: string, collectionIds: readonly string[]): boolean {
  if (d.appliesTo === 'all') return true
  if (d.appliesTo === 'products') return d.appliesToIds.includes(productId)
  return d.appliesToIds.some((id) => collectionIds.includes(id))
}

/** The value for this product: a per-product amount when the discount has one for it. */
function valueFor(d: DealDiscountRow, productId: string): number | null {
  const own = d.appliesTo === 'products' && d.method !== 'free_shipping' ? d.productValues : null
  if (own && Object.keys(own).length > 0) {
    const v = own[productId]
    return v !== undefined && v > 0 ? v : null
  }
  return d.value
}

/**
 * The discounts the Offers tab lists for one product, codes first in the merchant's order, then
 * automatic ones. Hidden: anything not active or out of date, used up, for some customers only,
 * an app's own, not a simple type (buy X get Y, combos, gifts), not reaching this product, and
 * every code the merchant did not pick.
 */
export function dealDiscountsFor(
  rows: readonly DealDiscountRow[],
  input: {
    productId: string
    collectionIds: readonly string[]
    codeIds: readonly string[]
    now: Date
  },
): EmiDealDiscount[] {
  const shown = (d: DealDiscountRow): EmiDealDiscount | null => {
    if (d.kind === 'code' && (!d.code || !input.codeIds.includes(d.id))) return null
    if (d.kind === 'automatic' && d.managedBy) return null
    if (!SIMPLE_TYPES.has(d.type) || d.goalBelow != null) return null
    if (d.customerEligibility !== 'all') return null
    if (!live(d, input.now) || !reaches(d, input.productId, input.collectionIds)) return null
    const value = valueFor(d, input.productId)
    if (value === null) return null
    return {
      code: d.kind === 'code' ? d.code : null,
      method: d.method,
      value,
      minSubtotalPaise: d.minSubtotalPaise,
      minQuantity: d.minQuantity,
    }
  }
  const codes = input.codeIds
    .map((id) => rows.find((d) => d.id === id && d.kind === 'code'))
    .filter((d): d is DealDiscountRow => d !== undefined)
  const automatic = rows.filter((d) => d.kind === 'automatic')
  return [...codes, ...automatic].map(shown).filter((d): d is EmiDealDiscount => d !== null)
}

/** Null when nothing in the deals can show, so the page hands the card nothing. */
export function dealsOrNull(deals: EmiDeals): EmiDeals | null {
  const any =
    deals.upi !== null ||
    deals.bankOffers.length > 0 ||
    deals.discounts.length > 0 ||
    deals.shipping !== null
  return any ? deals : null
}
