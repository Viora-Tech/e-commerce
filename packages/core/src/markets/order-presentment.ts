/** SOURCE OF TRUTH: an order's presentment figures — WHAT: the order's subtotal, shipping, discount, tax and total (and each line's unit price) in its market's currency, as checkout showed them / WHY: the shopper on /us pays the dollar total checkout showed; placeOrder records it on the order (`presentment_*_minor`) so the gateway charges exactly that and refunds convert at the same rate */
import {
  type MarketPricing,
  type PresentmentLine,
  presentmentCartMinor,
  presentmentLineMinor,
  presentmentMinor,
} from '@commerce/money'

/** The market pricing an order is charged in: null for rupees (India, or a market with no rate). */
export function chargedPricing(p: MarketPricing | null | undefined): MarketPricing | null {
  if (!p) return null
  return p.currency.toUpperCase() === 'INR' ? null : p
}

type OrderMoney = {
  lines: readonly { variantId: string; unitPricePaise: number; quantity: number }[]
  subtotalPaise: number
  shippingPaise: number
  discountPaise: number
  taxPaise: number
  totalPaise: number
}

export type OrderPresentment = {
  presentmentCurrency: string
  exchangeRate: string
  presentmentSubtotalMinor: number
  presentmentShippingMinor: number
  presentmentDiscountMinor: number
  presentmentTaxMinor: number
  presentmentTotalMinor: number
  /** Each line's one unit, in the order the lines came in. */
  lineUnitMinor: number[]
}

/**
 * The order's money in the market's currency, by the same sums the checkout summary makes
 * (`useFormatCart`): lines with a catalog's fixed price read as that price × quantity, and the
 * subtotal and total move with them; everything else converts on its own. Null for rupees.
 */
export function orderPresentment(
  pricing: MarketPricing | null | undefined,
  money: OrderMoney,
): OrderPresentment | null {
  const p = chargedPricing(pricing)
  if (!p) return null
  const lines: PresentmentLine[] = money.lines.map((l) => ({
    variantId: l.variantId,
    unitPricePaise: l.unitPricePaise,
    quantity: l.quantity,
    linePaise: l.unitPricePaise * l.quantity,
  }))
  const onCart = (paise: number) => presentmentCartMinor(paise, lines, money.subtotalPaise, p)
  return {
    presentmentCurrency: p.currency.toUpperCase(),
    exchangeRate: String(p.rate),
    presentmentSubtotalMinor: lines.reduce((n, l) => n + presentmentLineMinor(l, p), 0),
    presentmentShippingMinor: presentmentMinor(money.shippingPaise, p),
    presentmentDiscountMinor: presentmentMinor(money.discountPaise, p),
    presentmentTaxMinor: presentmentMinor(money.taxPaise, p),
    presentmentTotalMinor: onCart(money.totalPaise),
    lineUnitMinor: money.lines.map((l) => presentmentMinor(l.unitPricePaise, p, l.variantId)),
  }
}
