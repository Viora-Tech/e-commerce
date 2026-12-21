/** SOURCE OF TRUTH: an export order's money in the currency the customer paid in
 * WHAT:  `pricedInCustomerCurrency` (which orders), `orderInCurrency` (the order's, or one parcel's,
 *        prices, delivery, discount and fee, adding up exactly to what was paid), `goodsInCurrency`
 *        (its product lines as the invoice prints them) and `atInvoiceRate` (those in rupees).
 * WHY:   Owner, 21 Dec 2026: the invoice and the customs form of a parcel must show the same product
 *        value, whether or not the invoice is issued yet, so both work it out here.
 * WHERE: packages/invoices customer-currency.ts, shipping/customs-value.ts, shipping/invoice-number.ts.
 *        Pure, no database: settlement.ts reads the rows.
 */
import { type Currency, isCurrency, minorDigits } from '@commerce/money'
import { allocatePaise } from '../tax/gst'

/** Orders placed from here on, 22 Dec 2026 00:00 IST; earlier ones keep rupee invoices (owner). */
const CUSTOMER_CURRENCY_FROM = new Date('2026-12-22T00:00:00+05:30')

export const pricedInCustomerCurrency = (placedAt: Date): boolean =>
  placedAt.getTime() >= CUSTOMER_CURRENCY_FROM.getTime()

/** An order's, or one parcel's, money in the customer's currency, in its minor units. */
export type CurrencyMoney = {
  currency: Currency
  totalMinor: number
  shippingMinor: number
  feeMinor: number
  discountMinor: number
  /** One unit's price, by order line id. */
  unitMinor: ReadonlyMap<string, number>
  /** What rounding leaves over when there is no delivery charge to carry it. */
  goodsRoundingMinor: number
}

/** Rupee amounts of an order or a parcel. `adjustmentPaise`: a payment fee, or below 0 a discount. */
export type RupeeMoney = {
  shippingPaise: number
  discountPaise: number
  adjustmentPaise: number
  totalPaise: number
  /** Units by order line id. */
  quantities: ReadonlyMap<string, number>
}

export type OrderCurrencyInput = {
  order: RupeeMoney
  /** `shownMinor`: the price the shopper saw (`order_line.presentment_unit_price_minor`). */
  lines: readonly { id: string; unitPricePaise: number; shownMinor: number | null }[]
  /** `order.presentment_*`: what checkout showed. */
  shown: {
    currency: string | null
    totalMinor: number | null
    shippingMinor: number | null
    discountMinor: number | null
  }
  payments: readonly { currency: string; amountPaise: number; amountMinor: number | null }[]
  /** The order's live parcels, and which one is billed; null bills the whole order. */
  parcels: readonly RupeeMoney[]
  parcelAt: number | null
}

type Parts = Omit<CurrencyMoney, 'currency' | 'unitMinor'>

/**
 * The parts brought to exactly `totalMinor`. Prices keep what the shopper saw; what rounding
 * leaves over goes to delivery, as the rupee figures do it, else onto the goods. Checkout may
 * round every price and the total by themselves (to .99, or to whole units), so at most one unit
 * of the currency per price is rounding; more than that is a mistake, and answers null.
 */
export function balanceInCurrency(
  parts: Omit<Parts, 'goodsRoundingMinor'>,
  goodsMinor: number,
  units: number,
  currency: Currency,
): Parts | null {
  const { totalMinor, shippingMinor, feeMinor, discountMinor } = parts
  const off = totalMinor - (goodsMinor + shippingMinor + feeMinor - discountMinor)
  if (totalMinor <= 0 || Math.abs(off) > (units + 4) * 10 ** minorDigits(currency)) return null
  const onDelivery = shippingMinor > 0 && shippingMinor + off > 0
  const goodsRoundingMinor = onDelivery ? 0 : off
  if (goodsMinor + goodsRoundingMinor < discountMinor) return null
  return {
    ...parts,
    shippingMinor: onDelivery ? shippingMinor + off : shippingMinor,
    goodsRoundingMinor,
  }
}

const unitsOf = (m: RupeeMoney) => [...m.quantities.values()].reduce((n, q) => n + q, 0)

/**
 * What the order (or one parcel of it) comes to in the currency it was paid in. Null, so the
 * invoice stays in rupees, when part of it was paid in rupees (a gift card, store credit, cash) or
 * in a second currency, when it is not fully paid, when the currency is not one we can format, or
 * when the amounts do not add up. An order edited after it was placed takes its current rupee
 * amounts at the rate it was paid at: the prices checkout showed are for the old order.
 */
export function orderInCurrency(input: OrderCurrencyInput): CurrencyMoney | null {
  const { order, shown } = input
  const currency = input.payments[0]?.currency.toUpperCase()
  if (!currency || currency === 'INR' || !isCurrency(currency)) return null
  if (input.payments.some((p) => p.currency.toUpperCase() !== currency || !p.amountMinor)) {
    return null
  }
  const paidMinor = input.payments.reduce((n, p) => n + (p.amountMinor ?? 0), 0)
  const bookPaise = input.payments.reduce((n, p) => n + p.amountPaise, 0)
  if (order.totalPaise <= 0 || bookPaise < order.totalPaise) return null

  const atRate = (paise: number) => Math.round((paise * paidMinor) / bookPaise)
  const totalMinor = bookPaise === order.totalPaise ? paidMinor : atRate(order.totalPaise)
  const lines = input.lines.filter((l) => (order.quantities.get(l.id) ?? 0) > 0)
  const asPlaced =
    shown.currency?.toUpperCase() === currency &&
    shown.totalMinor === totalMinor &&
    lines.every((l) => l.shownMinor !== null)
  const figures = (placed: boolean) => {
    const unitMinor = new Map(
      lines.map((l) => [l.id, (placed ? l.shownMinor : null) ?? atRate(l.unitPricePaise)]),
    )
    const goodsOf = (m: RupeeMoney) =>
      [...m.quantities].reduce((n, [id, q]) => n + q * (unitMinor.get(id) ?? 0), 0)
    const take = (paise: number, minor: number | null) =>
      paise > 0 ? ((placed ? minor : null) ?? atRate(paise)) : 0
    const parts = balanceInCurrency(
      {
        totalMinor,
        shippingMinor: take(order.shippingPaise, shown.shippingMinor),
        feeMinor: atRate(Math.max(0, order.adjustmentPaise)),
        discountMinor:
          take(order.discountPaise, shown.discountMinor) +
          atRate(Math.max(0, -order.adjustmentPaise)),
      },
      goodsOf(order),
      unitsOf(order),
      currency,
    )
    return parts && { unitMinor, goodsOf, parts }
  }
  const whole = (asPlaced ? figures(true) : null) ?? figures(false)
  if (!whole) return null
  const { unitMinor, goodsOf, parts } = whole
  if (input.parcelAt === null) return { currency, unitMinor, ...parts }

  // Every parcel's share, so they add up to the order; all of them in the currency or none.
  const { parcels } = input
  const sent = (id: string) => parcels.reduce((n, p) => n + (p.quantities.get(id) ?? 0), 0)
  if (lines.some((l) => sent(l.id) !== order.quantities.get(l.id))) return null
  const share = (minor: number, weight: (p: RupeeMoney) => number) =>
    allocatePaise(minor, parcels.map(weight))
  const totals = share(parts.totalMinor, (p) => p.totalPaise)
  const shippings = share(parts.shippingMinor, (p) => p.shippingPaise)
  const fees = share(parts.feeMinor, (p) => Math.max(0, p.adjustmentPaise))
  const discounts = share(parts.discountMinor, (p) =>
    Math.max(0, p.discountPaise - Math.min(0, p.adjustmentPaise)),
  )
  const shares = parcels.map((p, i) =>
    balanceInCurrency(
      {
        totalMinor: totals[i] ?? 0,
        shippingMinor: shippings[i] ?? 0,
        feeMinor: fees[i] ?? 0,
        discountMinor: discounts[i] ?? 0,
      },
      goodsOf(p),
      unitsOf(p),
      currency,
    ),
  )
  const mine = shares[input.parcelAt]
  if (!mine || shares.some((s) => s === null)) return null
  return { currency, unitMinor, ...mine }
}

type GoodsLine = { grossMinor: number; unitMinor: number; discountMinor: number }

/**
 * The product lines as the invoice prints them, in order: price times units, what rounding left
 * over (on a line of one unit, where the price can simply move, else the last line) and each
 * line's share of the discount. Null when a line has no price, or would come to nothing.
 */
export function goodsInCurrency(
  money: CurrencyMoney,
  lines: readonly { id: string | undefined; quantity: number }[],
): GoodsLine[] | null {
  const goods: (GoodsLine & { quantity: number })[] = []
  for (const l of lines) {
    const unitMinor = l.id ? money.unitMinor.get(l.id) : undefined
    if (unitMinor === undefined) return null
    goods.push({
      quantity: l.quantity,
      grossMinor: unitMinor * l.quantity,
      unitMinor,
      discountMinor: 0,
    })
  }
  if (money.goodsRoundingMinor !== 0) {
    const line = goods.findLast((l) => l.quantity === 1) ?? goods.at(-1)
    if (!line) return null
    line.grossMinor += money.goodsRoundingMinor
    line.unitMinor = Math.round(line.grossMinor / line.quantity)
    if (line.grossMinor <= 0) return null
  }
  const cuts = allocatePaise(
    money.discountMinor,
    goods.map((l) => l.grossMinor),
  )
  return goods.map(({ quantity: _q, ...l }, i) => ({ ...l, discountMinor: cuts[i] ?? 0 }))
}

/** A foreign amount of an invoice in rupees, at that invoice's own rate: its rupee total over its foreign total. */
export const atInvoiceRate = (
  minor: number,
  invoice: { totalPaise: number; totalMinor: number },
): number => Math.round((minor * invoice.totalPaise) / invoice.totalMinor)
