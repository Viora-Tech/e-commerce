/** SOURCE OF TRUTH: checkout rules the browser runs — WHAT: the cash on delivery, minimum order and PIN code checks, the limits and the wording, name and colour helpers the storefront's checkout needs / WHY: the same pure checks run in the form and in `placeOrder`, and the shopper's browser must not download zod for them; the saved settings and their schema are in `settings.ts`, which exports all of this too */
import { PINCODE_PATTERN } from '../accounts/patterns'
import type { CheckoutSettings, CodRules } from './settings'

/* `@commerce/core/checkout-rules`: everything here and below is free of zod. */
export { GSTIN_MESSAGES } from '../tax/gstin'
export { checkoutBrandingVars } from './branding-vars'
export { applyCheckoutText } from './content-text'
export type { CheckoutFields, NameFormat } from './fields'
export { splitFullName } from './full-name'
export { stateForPincode, stateMatchesPincode } from './pincode-state'
export type { CheckoutSettings } from './settings'

export const CHECKOUT_LIMITS = {
  /** Most PIN codes a merchant can block from cash on delivery. */
  blockedPincodes: 5000,
  /** Longest order note a shopper can write. */
  note: 500,
  businessName: 120,
} as const

/** The two `recommendedMethod` values that are not a way to pay. */
export const RECOMMENDED_METHOD = {
  /** The first way to pay on offer, unless that is cash on delivery (the default). */
  automatic: '',
  /** No badge at all. */
  none: 'none',
} as const

export type CodDecision =
  | { allowed: true }
  | { allowed: false; reason: 'blocked_pincode' | 'over_limit'; limitPaise?: number }

/**
 * Whether cash on delivery can be offered for this order. `orderValuePaise`
 * is the items after discount plus shipping, before the COD fee, so adding
 * the fee never tips an order over the limit.
 */
export function codDecision(
  rules: CodRules,
  order: { pincode: string; orderValuePaise: number },
): CodDecision {
  if (rules.blockedPincodes.includes(checkoutPincode(order.pincode) ?? order.pincode.trim())) {
    return { allowed: false, reason: 'blocked_pincode' }
  }
  if (rules.maxOrderPaise > 0 && order.orderValuePaise > rules.maxOrderPaise) {
    return { allowed: false, reason: 'over_limit', limitPaise: rules.maxOrderPaise }
  }
  return { allowed: true }
}

/** How much more the shopper must add to reach the minimum order; 0 when it is met. */
export function minimumOrderShortfall(
  settings: Pick<CheckoutSettings, 'minimumOrderPaise'>,
  subtotalAfterDiscountPaise: number,
): number {
  if (settings.minimumOrderPaise <= 0) return 0
  return Math.max(0, settings.minimumOrderPaise - subtotalAfterDiscountPaise)
}

/**
 * The amount the minimum order and the COD limit judge (security audit D-07): lines that are
 * not gift cards, less the order discount. Gift cards are prepaid vouchers, not goods that
 * ship, so they neither help reach a minimum nor push an order over the COD limit. The whole
 * discount comes off the goods (it never makes the judged amount larger), on the server and in
 * the checkout preview alike.
 */
export function checkoutRuleSubtotalPaise(
  lines: readonly { giftCard: boolean; quantity: number; unitPricePaise: number }[],
  discountPaise: number,
): number {
  const goods = lines.reduce(
    (sum, l) => (l.giftCard ? sum : sum + l.quantity * l.unitPricePaise),
    0,
  )
  return Math.max(0, goods - Math.max(0, discountPaise))
}

/**
 * The PIN code a checkout is judged and stored by: six digits, spaces and dashes dropped.
 * Null when it is not one. Every rule (COD blocks, shipping zones) compares this form, so
 * `110-001` cannot slip past a block on `110001`.
 */
export function checkoutPincode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/[\s-]/g, '')
  return PINCODE_PATTERN.test(cleaned) ? cleaned : null
}
