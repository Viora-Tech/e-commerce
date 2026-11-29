/** SOURCE OF TRUTH: Cart drawer & upsells offer math — WHAT: a bundle (frequently bought together) as the combo deal it owns, quantity breaks as the automatic discounts they own, the prices the product page shows for both (worked out by the checkout's own evaluator), the post-purchase offer's price and which orders may still take it / WHY: Publish writes the discounts from these inputs and the storefront prices the offer through the same evaluator, so the product page, the cart and checkout show one price; pure and browser-safe, so the editor preview uses it too */
import { type DiscountCartLine, evaluateDiscount } from '../discounts/evaluate'
import type { DiscountInput } from '../discounts/schemas'
import type {
  CartBreakOffer,
  CartBundle,
  CartOfferDiscount,
  CartPostPurchase,
} from './offer-schemas'
import { inputRule } from './rewards'

/** Owned offer discounts stack with the other kinds; one per kind applies. */
const STACKS = { products: true, order: true, shipping: true }

/** The fields every owned automatic discount shares. */
function ownedBase(title: string) {
  return {
    title,
    kind: 'automatic' as const,
    code: null,
    minSubtotalPaise: null,
    minQuantity: null,
    goalBelow: null,
    productValues: null,
    bxgy: null,
    combos: null,
    shippingStates: [],
    maxShippingPaise: null,
    customerEligibility: 'all' as const,
    eligibleIds: [],
    combinesWith: STACKS,
    usageLimit: null,
    usagePerCustomer: null,
    startsAt: null,
    endsAt: null,
    status: 'active' as const,
  }
}

/**
 * A bundle's combo deal: the product and its picks, one of each, at the bundle discount. Null
 * without a discount, a product or a pick (then the row is display only, at full price).
 */
export function bundleDiscountInput(b: CartBundle): DiscountInput | null {
  if (!b.discount || !b.productId || b.itemIds.length === 0) return null
  const ids = [...new Set([b.productId, ...b.itemIds])]
  if (ids.length < 2) return null
  return {
    ...ownedBase(b.title || 'Bundle'),
    type: 'combo',
    method: 'percent',
    value: 0,
    appliesTo: 'all',
    appliesToIds: [],
    combos: [
      {
        scope: 'products',
        items: ids.map((id) => ({ id, quantity: 1 })),
        method: b.discount.method,
        value: b.discount.value,
      },
    ],
  }
}

/**
 * Quantity breaks as automatic product discounts, one per tier with a discount: `quantity` or
 * more items of the offer's products (counted together) take `percent` off each, and the tier
 * stops where the next one starts, so exactly the tier the shopper reached applies.
 */
export function breakDiscountInputs(o: CartBreakOffer): { index: number; input: DiscountInput }[] {
  if (o.productIds.length === 0) return []
  const sorted = o.tiers
    .map((t, index) => ({ t, index }))
    .sort((a, b) => a.t.quantity - b.t.quantity)
  return sorted.flatMap(({ t, index }, i) => {
    if (t.percent <= 0) return []
    const next = sorted[i + 1]?.t.quantity ?? null
    return [
      {
        index,
        input: {
          ...ownedBase(t.label || o.title),
          type: 'products' as const,
          method: 'percent' as const,
          value: t.percent,
          minQuantity: t.quantity,
          goalBelow: next,
          appliesTo: 'products' as const,
          appliesToIds: o.productIds,
        },
      },
    ]
  })
}

/** What an input takes off these lines, through the checkout's evaluator (0 when it does not apply). */
function offPaise(lines: DiscountCartLine[], input: DiscountInput | null): number {
  if (!input) return 0
  const r = evaluateDiscount({ lines }, inputRule('offer', input))
  return r.ok ? r.amountPaise : 0
}

export type BundlePrice = { totalPaise: number; bundlePaise: number; savingPaise: number }

/** A bundle's price with every item once: the full total and what the combo deal takes off. */
export function bundlePrice(
  b: CartBundle,
  items: { productId: string; variantId: string; unitPricePaise: number }[],
): BundlePrice {
  const lines = items.map((i) => ({ ...i, quantity: 1, collectionIds: [] }))
  const totalPaise = lines.reduce((n, l) => n + l.unitPricePaise, 0)
  const savingPaise = Math.min(totalPaise, offPaise(lines, bundleDiscountInput(b)))
  return { totalPaise, bundlePaise: totalPaise - savingPaise, savingPaise }
}

export type BreakPrice = {
  index: number
  quantity: number
  label: string
  popular: boolean
  percent: number
  /** `quantity` units at the full price. */
  fullPaise: number
  /** What `quantity` units cost with the tier's discount. */
  pricePaise: number
}

/** Each tier's price for one variant at `unitPricePaise`, in quantity order. */
export function breakPrices(
  o: CartBreakOffer,
  item: { productId: string; variantId: string; unitPricePaise: number },
): BreakPrice[] {
  const inputs = new Map(breakDiscountInputs(o).map((x) => [x.index, x.input]))
  return o.tiers
    .map((t, index) => {
      const lines = [{ ...item, quantity: t.quantity, collectionIds: [] }]
      const fullPaise = item.unitPricePaise * t.quantity
      const off = Math.min(fullPaise, offPaise(lines, inputs.get(index) ?? null))
      return {
        index,
        quantity: t.quantity,
        label: t.label,
        popular: t.popular,
        percent: t.percent,
        fullPaise,
        pricePaise: fullPaise - off,
      }
    })
    .sort((a, b) => a.quantity - b.quantity)
}

/** Round half away from zero, like the discount maths. */
const roundHalfUp = (n: number): number => Math.sign(n) * Math.round(Math.abs(n))

/** One unit's price on the post-purchase offer (the order line is booked at this price). */
export function offerUnitPrice(unitPaise: number, d: CartOfferDiscount | null): number {
  if (!d) return unitPaise
  const off = d.method === 'percent' ? roundHalfUp((unitPaise * d.value) / 10_000) : d.value
  return Math.max(0, unitPaise - Math.min(off, unitPaise))
}

/** The order facts the post-purchase offer checks. */
export type PostPurchaseOrder = {
  status: string
  paymentMethod: string | null
  checkoutPaidAt: Date | null
  fulfillmentStatus: string
  importedFrom: string | null
  placedAt: Date
}

export type PostPurchaseRefusal =
  | 'off'
  | 'not_cod'
  | 'paid'
  | 'not_open'
  | 'packed'
  | 'imported'
  | 'window_over'

/**
 * Why this order cannot take the post-purchase offer, or null when it can: the offer is on, the
 * order is cash on delivery, unpaid, open, nothing packed, worked here, and placed within the
 * offer's window. Prepaid orders are left out (an add-on would need a second payment).
 */
export function postPurchaseRefusal(
  pp: Pick<CartPostPurchase, 'enabled' | 'windowMinutes'>,
  o: PostPurchaseOrder,
  now: Date,
): PostPurchaseRefusal | null {
  if (!pp.enabled) return 'off'
  if (o.importedFrom) return 'imported'
  if (o.paymentMethod !== 'cod') return 'not_cod'
  if (o.checkoutPaidAt) return 'paid'
  if (o.status !== 'open') return 'not_open'
  if (o.fulfillmentStatus !== 'unfulfilled') return 'packed'
  const placed = o.placedAt.getTime()
  if (now.getTime() - placed > pp.windowMinutes * 60_000) return 'window_over'
  return null
}
