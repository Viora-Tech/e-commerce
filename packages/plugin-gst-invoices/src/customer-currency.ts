/** SOURCE OF TRUTH: settledInvoice, staysInRupees, refundsWholeOrder
 * WHAT:  The rupees of a tax invoice for an order paid in another currency, and, for exports
 *        placed from 22 Dec 2026, the invoice made in that currency beside them.
 * WHY:   Owner, 11 Dec 2026: the rupee value is what the gateway credited before its fee. Owner
 *        and CA, 21 Dec 2026: the invoice itself is in the currency the customer paid in, for new
 *        orders only; one already issued in rupees stays in rupees through every rebuild.
 * WHERE: issue.ts `orderSnapshot` and `regenerateDocument`, recorded-pdf.ts, credit-notes.ts. The
 *        figures: @commerce/invoices settled-base.ts and customer-currency.ts.
 */
import { parcelMoney, settlementPayments } from '@commerce/core/settlement'
import { fulfillmentOrder, type order as orderTable, type refund, type StoreTx } from '@commerce/db'
import {
  type DocumentSnapshot,
  foreignSettlement,
  inCustomerCurrency,
  orderInCurrency,
  type RupeeMoney,
  rebaseDocument,
  usesCustomerCurrency,
} from '@commerce/invoices'
import { and, asc, eq, ne } from 'drizzle-orm'

type OrderLine = {
  id: string
  quantity: number
  unitPricePaise: number
  shownMinor: number | null
}

/** True for a document that went out in rupees: a rebuild keeps the look it was issued with. */
export const staysInRupees = (status: string, prior: DocumentSnapshot): boolean =>
  status !== 'draft' && !prior.inCurrency

/**
 * A tax invoice for an order paid in another currency: its rupee value is what the gateway
 * credited before its fee (`payment.settled_base_paise`). The products keep their own price and
 * the delivery charge takes the whole difference (`rebaseDocument`). Until the gateway's figure
 * arrives (the fee sync) the total is the order's own; a rebuild under the same number
 * (`regenerateDocument`) or issuing a queued draft picks the figure up. An export of an order
 * placed from `CUSTOMER_CURRENCY_FROM` is also given its figures in the customer's currency,
 * which are what it prints. Orders paid in rupees are untouched.
 */
export async function settledInvoice(
  tx: StoreTx,
  input: {
    /** The invoice as the order was booked, its pre-order advance included. */
    doc: DocumentSnapshot
    order: typeof orderTable.$inferSelect
    lines: readonly OrderLine[]
    parcelId: string | null
    rupeesOnly: boolean
  },
): Promise<DocumentSnapshot> {
  const { doc, order: o } = input
  const payments = await settlementPayments(tx, o.id)
  const found = foreignSettlement(payments, doc.totals.totalPaise, o.totalPaise)
  if (!found) return doc
  const rupees: DocumentSnapshot = {
    ...rebaseDocument(doc, found.targetPaise ?? doc.totals.totalPaise),
    customerPaid: found.customerPaid,
  }
  if (input.rupeesOnly || !usesCustomerCurrency(doc)) return rupees

  const parcels = input.parcelId ? await parcelShares(tx, o.id) : []
  const at = input.parcelId ? parcels.findIndex((p) => p.id === input.parcelId) : null
  if (at === -1) return rupees
  const money = orderInCurrency({
    order: {
      shippingPaise: o.shippingPaise,
      discountPaise: o.discountPaise,
      adjustmentPaise: o.paymentAdjustmentPaise,
      totalPaise: o.totalPaise,
      quantities: new Map(input.lines.map((l) => [l.id, l.quantity])),
    },
    lines: input.lines,
    shown: {
      currency: o.presentmentCurrency,
      totalMinor: o.presentmentTotalMinor,
      shippingMinor: o.presentmentShippingMinor,
      discountMinor: o.presentmentDiscountMinor,
    },
    payments,
    parcels,
    parcelAt: at,
  })
  const made = money && inCustomerCurrency(rupees, doc, money, found.customerPaid.settled)
  if (!made?.inCurrency) return rupees
  const totalMinor = made.inCurrency.totals.totalPaise
  return {
    ...made,
    customerPaid: { ...found.customerPaid, amountMinor: totalMinor },
    inCurrency: { ...made.inCurrency, advanceMinor: advanceMinor(doc, payments) },
  }
}

/** The advance at the rate it was paid at: the whole payment converts to exactly what was paid. */
function advanceMinor(
  doc: DocumentSnapshot,
  payments: readonly { amountPaise: number; amountMinor: number | null }[],
): number | null {
  if (!doc.advance) return null
  const paidMinor = payments.reduce((n, p) => n + (p.amountMinor ?? 0), 0)
  const bookPaise = payments.reduce((n, p) => n + p.amountPaise, 0)
  return Math.round((doc.advance.amountPaise * paidMinor) / bookPaise)
}

/** Every live parcel's units and share of the order's rupees, in parcel order. */
async function parcelShares(
  tx: StoreTx,
  orderId: string,
): Promise<(RupeeMoney & { id: string })[]> {
  const rows = await tx
    .select({ id: fulfillmentOrder.id })
    .from(fulfillmentOrder)
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .orderBy(asc(fulfillmentOrder.position))
  const shares: (RupeeMoney & { id: string })[] = []
  for (const { id } of rows) {
    const m = await parcelMoney(tx, orderId, id)
    if (m) shares.push({ ...m, id, adjustmentPaise: m.paymentAdjustmentPaise })
  }
  return shares
}

/**
 * Whether a refund gives back everything the customer paid, in the currency they paid it (in
 * rupees when it was recorded by hand). A part refund can still cover the whole rupee invoice,
 * when the gateway credited less than the order's own rupees.
 */
export async function refundsWholeOrder(
  tx: StoreTx,
  r: Pick<typeof refund.$inferSelect, 'orderId' | 'amountPaise' | 'currency' | 'amountMinor'>,
): Promise<boolean> {
  const paid = await settlementPayments(tx, r.orderId)
  if (r.currency.toUpperCase() !== 'INR' && r.amountMinor !== null) {
    return r.amountMinor >= paid.reduce((n, p) => n + (p.amountMinor ?? 0), 0)
  }
  return r.amountPaise >= paid.reduce((n, p) => n + p.amountPaise, 0)
}
