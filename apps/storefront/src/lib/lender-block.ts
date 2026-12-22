import { lenderBlockContent, velocityBlockContent } from '@/data/checkout-lender'
import type { CheckoutMethod, LenderBlock } from './payments'

/** Each lender's smallest and largest order. Snapmint: their mail, 23 Nov 2026. Velocity gave
 *  none: only the merchant's own limits from its app (`own`) and its eligibility check decide. */
const LIMITS: Record<string, { minPaise: number; maxPaise: number }> = {
  snapmint: { minPaise: 199_00, maxPaise: 1_00_000_00 },
}

/**
 * What stops the lender taking this order: its amount (the lender's own limits, then the ones the
 * merchant set in its app), then the lender's own "no"; else null.
 */
export function lenderBlockFor(
  orderValuePaise: number,
  /** The lender's answer; undefined while it is asked or when it gave none (the option stays open). */
  visible: boolean | undefined,
  lenderId = 'snapmint',
  /** The merchant's limits from the method (`CheckoutMethod.limits`, Velocity); null: none. */
  own?: CheckoutMethod['limits'],
): LenderBlock | null {
  const limits = LIMITS[lenderId]
  if (limits && (orderValuePaise < limits.minPaise || orderValuePaise > limits.maxPaise)) {
    return 'amount'
  }
  if (own?.minPaise != null && orderValuePaise < own.minPaise) return 'amount'
  if (own?.maxPaise != null && orderValuePaise > own.maxPaise) return 'amount'
  return visible === false ? 'shopper' : null
}

/** What the lender's row says when it cannot take this order. */
export const lenderBlockNote = (lenderId: string, block: LenderBlock): string =>
  (lenderId === 'velocity' ? velocityBlockContent : lenderBlockContent)[block]

/** The ways to pay with the lender marked as blocked, still in their place. */
export const withLenderBlock = (
  methods: CheckoutMethod[],
  lenderId: string,
  block: LenderBlock | null,
): CheckoutMethod[] =>
  block ? methods.map((m) => (m.id === lenderId ? { ...m, blocked: block } : m)) : methods
