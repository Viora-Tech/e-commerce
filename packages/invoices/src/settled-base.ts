/** SOURCE OF TRUTH: rupee figures of an invoice for an order paid in another currency — WHAT: `rebaseDocument` (the document adds up to the rupees that came in: the products keep their own price, the delivery charge takes the whole difference) and `customerPaidText` ("£122.99"); `foreignSettlement` and the sharing rule itself are core's order/goods-value.ts, which the customs value of the same parcel uses too / WHY: owner, 21 Dec 2026: order #2575 shows the product at ₹11,499 and delivery at ₹2,946.41, together the ₹14,445.41 that £122.99 came in as. The gateway fee is not taken off: it is a separate expense with the gateway's own GST invoice. Export under LUT stays at 0% IGST */
import { allocateReceived } from '@commerce/core/goods-value'
import { formatMoney, isCurrency } from '@commerce/money'
import {
  applyTax,
  inclusiveTax,
  SHIPPING_CHARGES,
  summariseByHsn,
  summariseByRate,
  totalsOf,
} from './document'
import type { DocumentLine, DocumentSnapshot } from './snapshot'
import { amountInWords } from './words'

export {
  type ForeignSettlement,
  foreignSettlement,
  type SettlementPayment,
} from '@commerce/core/goods-value'

const sum = (lines: readonly DocumentLine[]) => lines.reduce((n, l) => n + l.totalPaise, 0)

/** A line billed at `totalPaise`, no discount on it; its tax is worked out after. */
function lineAt(l: DocumentLine, totalPaise: number): DocumentLine {
  const own = l.grossPaise === totalPaise || l.quantity <= 0
  return {
    ...l,
    unitPricePaise: own ? l.unitPricePaise : Math.round(totalPaise / l.quantity),
    grossPaise: totalPaise,
    discountPaise: 0,
    totalPaise,
  }
}

/**
 * The document brought to `receivedPaise`, the rupees that came in for it. Goods keep quantity ×
 * their own price; delivery takes the difference, the order-wide discount included, and a
 * charge that comes to nothing is left out. See `allocateReceived` for free delivery and for a
 * difference delivery cannot cover. Each rate's tax follows its new total (0 under LUT), and the
 * rate and HSN summaries, the totals and the amount in words follow the lines.
 */
export function rebaseDocument(doc: DocumentSnapshot, receivedPaise: number): DocumentSnapshot {
  if (doc.totals.totalPaise <= 0 || receivedPaise <= 0 || doc.lines.length === 0) return doc
  const isShipping = (l: DocumentLine) => l.charge && l.description.startsWith(SHIPPING_CHARGES)
  const goods = doc.lines.filter((l) => !l.charge)
  const shares = allocateReceived({
    goodsPaise: goods.map((l) => l.grossPaise),
    shippingPaise: sum(doc.lines.filter(isShipping)),
    feePaise: sum(doc.lines.filter((l) => l.charge && !isShipping(l))),
    receivedPaise,
  })
  const lines = doc.lines.flatMap((l) => {
    if (!l.charge) return [lineAt(l, shares.goodsPaise[goods.indexOf(l)] ?? 0)]
    const paise = isShipping(l) ? shares.shippingPaise : shares.feePaise
    return paise > 0 ? [lineAt(l, paise)] : []
  })
  return { ...doc, ...retaxed(lines, doc.interState) }
}

/** The lines with each rate's tax worked out on its total, and the summaries that follow. */
export function retaxed(lines: DocumentLine[], interState: boolean) {
  for (const ratePercent of new Set(lines.map((l) => l.ratePercent))) {
    const members = lines.filter((l) => l.ratePercent === ratePercent)
    // A rate that carried no tax (LUT, composition) still carries none.
    const taxed = members.some((l) => l.cgstPaise + l.sgstPaise + l.igstPaise > 0)
    const tax = taxed ? inclusiveTax(sum(members), ratePercent) : 0
    applyTax(members, tax, interState ? 0 : Math.floor(tax / 2), interState)
  }
  const totals = totalsOf(lines)
  return {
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
