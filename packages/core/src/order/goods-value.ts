/** SOURCE OF TRUTH: goodsAfterReductions, allocateReceived, foreignSettlement
 * WHAT:  What the goods of a document are worth, line by line, once the order's discount, fees and
 *        delivery are settled. Paid in rupees: each line less its share of the discount. Paid in
 *        another currency: the goods keep their own rupee price and the delivery charge takes the
 *        whole difference to the rupees that came in.
 * WHY:   Owner, 21 Dec 2026 (order #2575: £122.99 came in as ₹14,445.41; the product stays
 *        ₹11,499 and delivery is ₹2,946.41). The GST export invoice and the value declared to
 *        customs must show the same product figures, so both call these. The gateway fee is never
 *        taken off: it is a separate expense with the gateway's own GST invoice.
 * WHERE: packages/invoices (`buildDocument`, `rebaseDocument`), shipping/customs-value.ts.
 *        Pure, no database: settlement.ts reads the rows.
 */
import { allocatePaise, type GstLineInput } from '../tax/gst'

/**
 * Each goods line after the order-level reductions, as the invoice prints it: within a GST rate,
 * whatever that rate's amount does not cover of its goods (and, for the principal rate, of the
 * charges) is spread over its lines by value. More than its goods (rounding on an older order)
 * lands on the rate's last line, so the total still matches.
 */
export function goodsAfterReductions(input: {
  lines: readonly GstLineInput[]
  /** What was charged per GST rate (`splitByRate`, or as recorded at checkout). */
  groups: ReadonlyArray<{ ratePercent: number; amountPaise: number }>
  principalRate: number
  /** Delivery and payment fee, billed at the principal rate. */
  chargesPaise: number
}): number[] {
  const nets = input.lines.map((l) => l.grossPaise)
  for (const g of input.groups) {
    const members = input.lines.flatMap((l, i) => (l.ratePercent === g.ratePercent ? [i] : []))
    const gross = members.reduce((sum, i) => sum + (nets[i] ?? 0), 0)
    const own = g.amountPaise - (g.ratePercent === input.principalRate ? input.chargesPaise : 0)
    const cut = Math.min(gross - own, gross)
    if (cut >= 0) {
      const cuts = allocatePaise(
        cut,
        members.map((i) => nets[i] ?? 0),
      )
      members.forEach((i, at) => {
        nets[i] = (nets[i] ?? 0) - (cuts[at] ?? 0)
      })
    } else {
      const last = members.at(-1)
      if (last !== undefined) nets[last] = (nets[last] ?? 0) - cut
    }
  }
  return nets
}

/**
 * The rupees that came in for a document, shared over its lines: goods keep their own price
 * (`goodsPaise`, quantity × unit price) and delivery takes the whole difference, the order-wide
 * discount and the conversion included. Free delivery, or a difference delivery cannot cover:
 * delivery is 0 and the goods share the rest in proportion, exact to the paisa. A payment fee
 * keeps its amount while there is room for it. Nothing is ever negative.
 */
export function allocateReceived(input: {
  goodsPaise: readonly number[]
  shippingPaise: number
  feePaise: number
  receivedPaise: number
}): { goodsPaise: number[]; shippingPaise: number; feePaise: number } {
  const received = Math.max(0, input.receivedPaise)
  const goods = input.goodsPaise.reduce((sum, g) => sum + g, 0)
  const rest = received - goods
  if (input.shippingPaise > 0 && rest > 0) {
    const feePaise = Math.min(input.feePaise, rest)
    return { goodsPaise: [...input.goodsPaise], shippingPaise: rest - feePaise, feePaise }
  }
  const feePaise = input.shippingPaise <= 0 && input.feePaise < received ? input.feePaise : 0
  return {
    goodsPaise: allocatePaise(received - feePaise, input.goodsPaise),
    shippingPaise: 0,
    feePaise,
  }
}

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
  /** This document's share of what the customer paid; `settled` once the gateway has said. */
  customerPaid: { currency: string; amountMinor: number; settled: boolean }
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
