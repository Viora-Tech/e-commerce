/** SOURCE OF TRUTH: free gift discount amount and goal — WHAT: which gift unit a `gift` discount gives (the cheapest unit of the gift products, one per order), what it takes off, and the cart a goal is measured on without that unit / WHY: the Cart drawer app's "spend X, get a gift" tier; adding the gift must never help reach its own goal, and the evaluator, the drawer's bar and checkout share this one sum */
import { roundToWholeUnit } from '@commerce/money'
import type { DiscountCartLine } from './evaluate'

/** Gift units one order gets. */
const GIFT_UNITS_PER_ORDER = 1

type GiftRule = {
  method: 'percent' | 'fixed' | 'free_shipping'
  value: number
  appliesToIds: string[]
}

export type GiftOutcome = {
  /** What the gift unit takes off (0 when no gift unit is in the cart). */
  amountPaise: number
  /** The cart's subtotal without the gift unit it gives: what an amount goal is measured on. */
  basePaise: number
  /** Items in the cart without the gift unit it gives: what a quantity goal is measured on. */
  items: number
}

/** The gift units in the cart, cheapest first, and what one takes off. */
export function giftOutcome(lines: DiscountCartLine[], rule: GiftRule): GiftOutcome {
  const ids = new Set(rule.appliesToIds)
  const total = lines.reduce((n, l) => n + l.quantity * l.unitPricePaise, 0)
  const count = lines.reduce((n, l) => n + l.quantity, 0)
  const giftPrices = lines
    .filter((l) => ids.has(l.productId))
    .flatMap((l) => Array.from({ length: l.quantity }, () => l.unitPricePaise))
    .sort((a, b) => a - b)
    .slice(0, GIFT_UNITS_PER_ORDER)
  const given = giftPrices.reduce((n, p) => n + p, 0)
  const amountPaise =
    rule.method === 'free_shipping'
      ? 0
      : giftPrices.reduce((n, price) => {
          const raw =
            rule.method === 'percent' ? roundToWholeUnit((price * rule.value) / 10_000) : rule.value
          return n + Math.max(0, Math.min(raw, price))
        }, 0)
  return { amountPaise, basePaise: total - given, items: count - giftPrices.length }
}
