/** SOURCE OF TRUTH: an export invoice made in the currency the customer paid in
 * WHAT:  `usesCustomerCurrency` (which documents), `inCustomerCurrency` (core's `orderInCurrency`
 *        figures on the document beside the rupee ones),
 *        `printedDocument` (the figures the PDF shows) and `rupeeNote` (the one rupee line).
 * WHY:   Owner and CA, 21 Dec 2026: the rupee price changes every day, the price in the currency
 *        the money came in does not, so the invoice is made in that currency. The rupee figures
 *        are untouched: GST returns and registers keep reading them.
 * WHERE: Built by plugin-gst-invoices customer-currency.ts, printed by templates/view.ts. When the
 *        foreign amounts cannot be made to agree every function here answers null, and the
 *        document prints rupees as before: a rupee invoice is right, a wrong number is not.
 */
import {
  balanceInCurrency,
  type CurrencyMoney,
  goodsInCurrency,
  pricedInCustomerCurrency,
} from '@commerce/core/customer-currency'
import { type Currency, isCurrency, minorDigits } from '@commerce/money'
import type { PrintableDocument } from './challan'
import { SHIPPING_CHARGES } from './document'
import { formatRupees } from './money'
import { retaxed } from './settled-base'
import type { CurrencyFigures, DocumentLine, DocumentSnapshot } from './snapshot'
import { currencyAmountInWords } from './words'

export {
  type OrderCurrencyInput,
  orderInCurrency,
  type RupeeMoney,
} from '@commerce/core/customer-currency'

/** Exports only: goods delivered inside India are invoiced in rupees, whatever they were paid in. */
export const usesCustomerCurrency = (doc: DocumentSnapshot): boolean =>
  doc.kind === 'tax_invoice' &&
  doc.exportSupply !== null &&
  pricedInCustomerCurrency(new Date(doc.order.placedAt))

/** The document's lines at the currency's amounts, before tax; null when they do not fit. */
function currencyLines(doc: DocumentSnapshot, money: CurrencyMoney): DocumentLine[] | null {
  const at = (l: DocumentLine, gross: number, unit = gross): DocumentLine => ({
    ...l,
    unitPricePaise: unit,
    grossPaise: gross,
    discountPaise: 0,
    totalPaise: gross,
  })
  const products = doc.lines.filter((l) => !l.charge)
  const priced = goodsInCurrency(
    money,
    products.map((l) => ({ id: l.orderLineId ?? undefined, quantity: l.quantity })),
  )
  if (!priced) return null
  const goods = products.flatMap((l, i) => {
    const p = priced[i]
    if (!p) return []
    const line = at(l, p.grossMinor, p.unitMinor)
    return [{ ...line, discountPaise: p.discountMinor, totalPaise: p.grossMinor - p.discountMinor }]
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
  const parts = balanceInCurrency(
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
