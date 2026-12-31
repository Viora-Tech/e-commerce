/** SOURCE OF TRUTH: the discount on automatic upsells — WHAT: the automatic buy X get Y discount Publish writes over the products automatic mode suggests (`autoUpsellDiscountInput`), what it takes off one unit (`upsellOffPaise`, the evaluator's own rounding) and the cards marked with it (`withAutoOffer`) / WHY: picks change cart by cart, so the discount covers the merchant's curated suggestion pool and the drawer says "Add for ₹X less" only on cards the stored discount really covers; pure, paise integers */
import type { DrawerUpsell } from '@commerce/blocks/cart-upsell'
import { roundToWholeUnit } from '@commerce/money'
import type { DiscountInput } from '../discounts/schemas'
import type { CartUpsells } from './schemas'

/** Most products one discount covers (the discount form's own cap). */
export const MAX_AUTO_UPSELL_TARGETS = 500

const STACKS = { products: true, order: true, shipping: true }

/**
 * The automatic upsells' discount: a suggested product is cheaper when bought with something
 * else (X = the upsell trigger, or any item). Null outside automatic mode, without a discount,
 * or with no product to cover.
 */
export function autoUpsellDiscountInput(
  u: CartUpsells,
  targetIds: readonly string[],
): DiscountInput | null {
  if (u.mode !== 'auto' || !u.autoDiscount || targetIds.length === 0) return null
  const ids = [...new Set(targetIds)].slice(0, MAX_AUTO_UPSELL_TARGETS)
  const anyItem = u.trigger === 'all' || u.triggerIds.length === 0
  const buysCommon = { kind: 'quantity' as const, quantity: 1, amountPaise: 0 }
  return {
    title: u.title ? `${u.title} (suggested)` : 'Cart suggestions',
    type: 'bxgy',
    kind: 'automatic',
    code: null,
    method: u.autoDiscount.method,
    value: u.autoDiscount.value,
    minSubtotalPaise: null,
    minQuantity: null,
    appliesTo: 'all',
    appliesToIds: [],
    productValues: null,
    bxgy: {
      buys: anyItem
        ? { appliesTo: 'all', ids: [], ...buysCommon }
        : {
            appliesTo: u.trigger === 'collections' ? 'collections' : 'products',
            ids: u.triggerIds,
            ...buysCommon,
          },
      gets: { appliesTo: 'products', ids, quantity: 1 },
      maxUsesPerOrder: null,
    },
    combos: null,
    shippingStates: [],
    maxShippingPaise: null,
    customerEligibility: 'all',
    eligibleIds: [],
    combinesWith: STACKS,
    usageLimit: null,
    usagePerCustomer: null,
    startsAt: null,
    endsAt: null,
    status: 'active',
  }
}

/** Off one unit: a percent in basis points rounded as checkout rounds, never above the price. */
export function upsellOffPaise(
  offer: { method: 'percent' | 'fixed'; value: number },
  pricePaise: number,
): number {
  const raw =
    offer.method === 'percent' ? roundToWholeUnit((pricePaise * offer.value) / 10_000) : offer.value
  return Math.max(0, Math.min(raw, pricePaise))
}

/**
 * The cards the stored discount covers, each variant with what it takes off (`lessPaise`).
 * Cards outside `covered` stay as they are.
 */
export function withAutoOffer(
  upsells: readonly DrawerUpsell[],
  offer: { method: 'percent' | 'fixed'; value: number },
  covered: ReadonlySet<string>,
): DrawerUpsell[] {
  return upsells.map((u) =>
    covered.has(u.productId)
      ? {
          ...u,
          variants: u.variants.map((v) => {
            const less = upsellOffPaise(offer, v.pricePaise)
            return less > 0 ? { ...v, lessPaise: less } : v
          }),
        }
      : u,
  )
}
