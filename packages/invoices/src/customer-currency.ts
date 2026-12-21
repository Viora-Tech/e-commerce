/** SOURCE OF TRUTH: an export invoice made in the currency the customer paid in
 * WHAT:  `usesCustomerCurrency` (which orders), `orderInCurrency` (the order's, or one parcel's,
 *        product prices, delivery, discount and fee in that currency, adding up exactly to what
 *        was paid), `inCustomerCurrency` (those figures on the document beside the rupee ones),
 *        `printedDocument` (the figures the PDF shows) and `rupeeNote` (the one rupee line).
 * WHY:   Owner and CA, 21 Dec 2026: the rupee price changes every day, the price in the currency
 *        the money came in does not, so the invoice is made in that currency. The rupee figures
 *        are untouched: GST returns, registers and customs keep reading them.
 * WHERE: Built by plugin-gst-invoices customer-currency.ts, printed by templates/view.ts. When the
 *        foreign amounts cannot be made to agree every function here answers null, and the
 *        document prints rupees as before: a rupee invoice is right, a wrong number is not.
 */
import { allocatePaise } from '@commerce/core/gst'
import { type Currency, isCurrency, minorDigits } from '@commerce/money'
import type { PrintableDocument } from './challan'
import { SHIPPING_CHARGES } from './document'
import { formatRupees } from './money'
import { retaxed } from './settled-base'
import type { CurrencyFigures, DocumentLine, DocumentSnapshot } from './snapshot'
import { currencyAmountInWords } from './words'

/** Orders placed from here on, 22 Dec 2026 00:00 IST; earlier ones keep rupee invoices (owner). */
const CUSTOMER_CURRENCY_FROM = new Date('2026-12-22T00:00:00+05:30')

/** Exports only: goods delivered inside India are invoiced in rupees, whatever they were paid in. */
export const usesCustomerCurrency = (doc: DocumentSnapshot): boolean =>
  doc.kind === 'tax_invoice' &&
  doc.exportSupply !== null &&
  new Date(doc.order.placedAt).getTime() >= CUSTOMER_CURRENCY_FROM.getTime()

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
function balanced(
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
    const parts = balanced(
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
    balanced(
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

/** The document's lines at the currency's amounts, before tax; null when they do not fit. */
function currencyLines(doc: DocumentSnapshot, money: CurrencyMoney): DocumentLine[] | null {
  const at = (l: DocumentLine, gross: number, unit = gross): DocumentLine => ({
    ...l,
    unitPricePaise: unit,
    grossPaise: gross,
    discountPaise: 0,
    totalPaise: gross,
  })
  const goods: DocumentLine[] = []
  for (const l of doc.lines) {
    if (l.charge) continue
    const unit = l.orderLineId ? money.unitMinor.get(l.orderLineId) : undefined
    if (unit === undefined) return null
    goods.push(at(l, unit * l.quantity, unit))
  }
  if (money.goodsRoundingMinor !== 0) {
    // On a line of one unit, where the price can simply move; else the last line.
    const line = goods.findLast((l) => l.quantity === 1) ?? goods.at(-1)
    if (!line) return null
    line.grossPaise += money.goodsRoundingMinor
    line.totalPaise = line.grossPaise
    line.unitPricePaise = Math.round(line.grossPaise / line.quantity)
    if (line.grossPaise <= 0) return null
  }
  const cuts = allocatePaise(
    money.discountMinor,
    goods.map((l) => l.grossPaise),
  )
  goods.forEach((l, i) => {
    l.discountPaise = cuts[i] ?? 0
    l.totalPaise = l.grossPaise - l.discountPaise
  })
  let shippingMinor = money.shippingMinor
  let feeMinor = money.feeMinor
  const charges = doc.lines.flatMap((l) => {
    if (!l.charge) return []
    const shipping = l.description.startsWith(SHIPPING_CHARGES)
    const minor = shipping ? shippingMinor : feeMinor
    if (shipping) shippingMinor = 0
    else feeMinor = 0
    return minor > 0 ? [at(l, minor)] : []
  })
  const lines = [...goods, ...charges]
  const total = lines.reduce((n, l) => n + l.totalPaise, 0)
  return total === money.totalMinor && lines.every((l) => l.totalPaise >= 0) ? lines : null
}

/**
 * `doc` with its figures in the customer's currency beside the rupee ones. `asBooked` is the same
 * document before `rebaseDocument`, whose lines still have the discount and the delivery charge.
 * The tax inside is worked out per rate as the rupee tax is; where the two would not agree at the
 * document's own rate (goods of several GST rates with IGST paid) the invoice stays in rupees.
 */
export function inCustomerCurrency(
  doc: DocumentSnapshot,
  asBooked: DocumentSnapshot,
  money: CurrencyMoney,
  settled: boolean,
): DocumentSnapshot | null {
  const lines = currencyLines(asBooked, money)
  if (!lines) return null
  const { amountInWords: _rupees, ...figures } = retaxed(lines, doc.interState)
  const rate = doc.totals.totalPaise / figures.totals.totalPaise
  const rounding = (figures.taxSummary.length + 1) * (rate + 1)
  if (Math.abs(figures.totals.taxPaise * rate - doc.totals.taxPaise) > rounding) return null
  return {
    ...doc,
    inCurrency: {
      currency: money.currency,
      settled,
      ...figures,
      amountInWords: currencyAmountInWords(figures.totals.totalPaise, money.currency),
      advanceMinor: null,
    },
  }
}

/**
 * An invoice in the customer's currency whose rupee amounts were just edited by hand: every
 * figure follows the new rupee amounts at the rate the invoice was issued with, so the two can
 * never disagree. Null when they cannot be made to agree.
 */
export function editedInCurrency(
  prior: DocumentSnapshot,
  next: DocumentSnapshot,
): CurrencyFigures | null {
  const was = prior.inCurrency
  if (!was || !isCurrency(was.currency) || prior.totals.totalPaise <= 0) return null
  const { currency } = was
  const atRate = (paise: number) =>
    Math.round((paise * was.totals.totalPaise) / prior.totals.totalPaise)
  // Older lines may lack an order line id: number them for the lookup.
  const keyed = {
    ...next,
    lines: next.lines.map((l, i) => ({ ...l, orderLineId: l.charge ? undefined : `${i}` })),
  }
  const goods = keyed.lines.filter((l) => !l.charge)
  const unitMinor = new Map(goods.map((l) => [l.orderLineId ?? '', atRate(l.unitPricePaise)]))
  const charged = (shipping: boolean) =>
    next.lines
      .filter((l) => l.charge && l.description.startsWith(SHIPPING_CHARGES) === shipping)
      .reduce((n, l) => n + l.totalPaise, 0)
  const parts = balanced(
    {
      totalMinor: atRate(next.totals.totalPaise),
      shippingMinor: atRate(charged(true)),
      feeMinor: atRate(charged(false)),
      discountMinor: atRate(next.totals.discountPaise),
    },
    goods.reduce((n, l) => n + l.quantity * (unitMinor.get(l.orderLineId ?? '') ?? 0), 0),
    goods.reduce((n, l) => n + l.quantity, 0),
    currency,
  )
  if (!parts) return null
  const made = inCustomerCurrency(
    { ...next, inCurrency: null },
    keyed as DocumentSnapshot,
    { currency, unitMinor, ...parts },
    was.settled,
  )?.inCurrency
  if (!made) return null
  return {
    ...made,
    advanceMinor: was.advanceMinor,
    lines: made.lines.map(({ orderLineId: key, ...l }) => {
      const id = key === undefined ? undefined : next.lines[Number(key)]?.orderLineId
      return id ? { ...l, orderLineId: id } : l
    }),
  }
}

/**
 * The document as its PDF prints it, with the currency its money is in. In the customer's
 * currency the `*Paise` fields then hold that currency's minor units: format them with
 * the view's `money` and `amount` only.
 */
export function printedDocument(doc: PrintableDocument): {
  doc: PrintableDocument
  currency: Currency
} {
  const f = doc.inCurrency
  if (!f || !isCurrency(f.currency)) return { doc, currency: 'INR' }
  return {
    currency: f.currency,
    doc: {
      ...doc,
      lines: f.lines,
      taxSummary: f.taxSummary,
      hsnSummary: f.hsnSummary,
      totals: f.totals,
      amountInWords: f.amountInWords,
      advance:
        doc.advance && f.advanceMinor !== null
          ? { ...doc.advance, amountPaise: f.advanceMinor }
          : null,
    },
  }
}

/** Rupees per unit of the currency: the rupee total over the total printed. */
function rupeesPerUnit(doc: PrintableDocument): string | null {
  const f = doc.inCurrency
  if (!f || f.totals.totalPaise <= 0) return null
  const rate = doc.totals.totalPaise / 100 / (f.totals.totalPaise / 10 ** minorDigits(f.currency))
  // Four decimals; a currency worth less than a rupee (yen) needs more to say the same.
  return rate.toFixed(rate < 1 ? 6 : 4)
}

/**
 * The rupee line under the totals: "Total in rupees ₹14,445.41 (1 GBP = ₹117.4519)". Until the
 * gateway says what it credited, the rupees are the order's own, and the line says so.
 */
export function rupeeNote(doc: PrintableDocument): string | null {
  const rate = rupeesPerUnit(doc)
  if (!rate || !doc.inCurrency) return null
  const label = doc.inCurrency.settled ? 'Total in rupees' : 'Order value in rupees'
  return `${label} ${formatRupees(doc.totals.totalPaise)} (1 ${doc.inCurrency.currency} = ₹${rate})`
}
