/** SOURCE OF TRUTH: rupee figures of an invoice for an order paid in another currency — WHAT: `foreignSettlement` (what the customer paid, and the rupees the gateway credited before its fee for this document's share), `rebaseDocument` (scale every line so they add up exactly to those rupees, the rounding left on the last line) and `customerPaidText` ("£122.99") / WHY: owner, 11 Dec 2026: an export invoice shows the rupees that really came in (order #2575: £122.99 credited as ₹14,446, not the ₹14,780 India prices booked). The gateway fee is not taken off: it is a separate expense with the gateway's own GST invoice. Export under LUT stays at 0% IGST */
import { formatMoney, isCurrency } from '@commerce/money'
import { summariseByHsn, summariseByRate, totalsOf } from './document'
import type { DocumentLine, DocumentSnapshot } from './snapshot'
import { amountInWords } from './words'

/** One captured (or since refunded) payment of the order, as the invoice reads it. */
export type SettlementPayment = {
  currency: string
  /** Our rupee book figure. */
  amountPaise: number
  /** What was charged in `currency`; null on rupee payments. */
  amountMinor: number | null
  /** What the gateway converted a foreign payment to, before its fee; null until it says. */
  settledBasePaise: number | null
}

export type ForeignSettlement = {
  customerPaid: NonNullable<DocumentSnapshot['customerPaid']>
  /** The rupees this document should add up to; null while the gateway has not said. */
  targetPaise: number | null
}

/**
 * For an order paid in another currency: what the customer paid (this document's share of it)
 * and the rupees the document should come to. Null for an order paid in rupees only. Rupee
 * tenders beside it (gift card, store credit) count at their own amount. `documentPaise` is the
 * document's total as built from the order; `orderPaise` the order's, so a parcel's invoice
 * takes its share. The base is known only once every foreign payment has its settled figure.
 */
export function foreignSettlement(
  payments: readonly SettlementPayment[],
  documentPaise: number,
  orderPaise: number,
): ForeignSettlement | null {
  const foreign = payments.filter((p) => p.currency.toUpperCase() !== 'INR')
  const first = foreign[0]
  if (!first || documentPaise <= 0) return null
  const share = orderPaise > 0 && documentPaise !== orderPaise ? documentPaise / orderPaise : 1
  const paidMinor = foreign.reduce((n, p) => n + (p.amountMinor ?? 0), 0)
  const customerPaid = {
    currency: first.currency.toUpperCase(),
    amountMinor: Math.round(paidMinor * share),
    settled: false,
  }
  const known = foreign.every(
    (p) => typeof p.settledBasePaise === 'number' && p.settledBasePaise > 0,
  )
  const bookPaise = payments.reduce((n, p) => n + p.amountPaise, 0)
  if (!known || bookPaise <= 0) return { customerPaid, targetPaise: null }
  const basePaise = payments.reduce(
    (n, p) => n + (p.currency.toUpperCase() === 'INR' ? p.amountPaise : (p.settledBasePaise ?? 0)),
    0,
  )
  return {
    customerPaid: { ...customerPaid, settled: true },
    targetPaise: Math.round((documentPaise * basePaise) / bookPaise),
  }
}

/** One line scaled to a new total; its tax (0 under LUT) scales with it. */
function scaleLine(l: DocumentLine, totalPaise: number): DocumentLine {
  if (l.totalPaise === totalPaise) return l
  const k = l.totalPaise > 0 ? totalPaise / l.totalPaise : 0
  const cgstPaise = Math.round(l.cgstPaise * k)
  const sgstPaise = Math.round(l.sgstPaise * k)
  const igstPaise = Math.round(l.igstPaise * k)
  // A line with no discount keeps none; otherwise the discount is what the gross does not cover.
  const grossPaise =
    l.discountPaise > 0 ? Math.max(totalPaise, Math.round(l.grossPaise * k)) : totalPaise
  return {
    ...l,
    unitPricePaise: l.quantity === 1 ? grossPaise : Math.round(l.unitPricePaise * k),
    grossPaise,
    discountPaise: grossPaise - totalPaise,
    taxablePaise: totalPaise - cgstPaise - sgstPaise - igstPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise,
  }
}

/**
 * The document with every line (goods and charges) scaled so the lines add up exactly to
 * `targetPaise`, the rounding remainder on the last line; totals, the rate and HSN summaries
 * and the amount in words follow. Unchanged when it already comes to that, or has no value.
 */
export function rebaseDocument(doc: DocumentSnapshot, targetPaise: number): DocumentSnapshot {
  const from = doc.totals.totalPaise
  if (from <= 0 || targetPaise <= 0 || from === targetPaise || doc.lines.length === 0) return doc
  let given = 0
  const lines = doc.lines.map((l, i) => {
    const last = i === doc.lines.length - 1
    const total = last ? targetPaise - given : Math.round((l.totalPaise * targetPaise) / from)
    given += total
    return scaleLine(l, total)
  })
  const totals = totalsOf(lines)
  return {
    ...doc,
    lines,
    taxSummary: summariseByRate(lines),
    hsnSummary: summariseByHsn(lines),
    totals,
    amountInWords: amountInWords(totals.totalPaise),
  }
}

/** "£122.99": the customer's payment in its own currency. */
export function customerPaidText(paid: NonNullable<DocumentSnapshot['customerPaid']>): string {
  const code = paid.currency.toUpperCase()
  if (isCurrency(code)) return formatMoney(paid.amountMinor, code, { showZeroDecimals: true })
  return `${code} ${(paid.amountMinor / 100).toFixed(2)}`
}
