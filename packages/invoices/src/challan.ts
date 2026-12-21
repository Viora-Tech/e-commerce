/** SOURCE OF TRUTH: buildChallan, ChallanSnapshot, CHALLAN_COPIES, CHALLAN_SERIES, suggestedChallanValue, defaultChallanReason
 * WHAT:  A delivery challan: the paper that goes with goods sent without a GST invoice, such as a
 *        free warranty replacement. Built from the order as any document, then cut down to what
 *        the rule lists.
 * WHY:   CGST Rules 2017, rule 55 (read on 19 Dec 2026 at taxinformation.cbic.gov.in, Chapter VI,
 *        rule 55): (1) date and number (a serial of at most 16 characters, in one or more series);
 *        consigner's and consignee's name, address and GSTIN if registered; HSN and description;
 *        quantity; taxable value; tax rate and amount only "where the transportation is for supply
 *        to the consignee"; place of supply for inter-State movement; signature. (2) Three marked
 *        copies. These goods are not supplied, so no tax rate or amount is printed.
 * WHERE: @commerce/plugin-gst-invoices challan.ts (numbers, storing), templates/view.ts (printing).
 */
import { allocatePaise, sameState } from '@commerce/core/gst'
import { z } from 'zod'
import { inclusiveTax, summariseByHsn, totalsOf } from './document'
import type { Series } from './series'
import { type DocumentLine, type DocumentSnapshot, DocumentSnapshotSchema } from './snapshot'
import { amountInWords } from './words'

export const DELIVERY_CHALLAN = 'delivery_challan'

/** A challan as stored and printed: a document's snapshot with a kind no invoice list knows. */
export const ChallanSnapshotSchema = DocumentSnapshotSchema.extend({
  kind: z.literal(DELIVERY_CHALLAN),
})
export type ChallanSnapshot = z.infer<typeof ChallanSnapshotSchema>

/** Anything the PDF templates can draw. */
export type PrintableDocument = DocumentSnapshot | ChallanSnapshot

/** Rule 55(2): the mark on each of the three copies, in print order. */
export const CHALLAN_COPIES = [
  'ORIGINAL FOR CONSIGNEE',
  'DUPLICATE FOR TRANSPORTER',
  'TRIPLICATE FOR CONSIGNER',
] as const

/**
 * The challans' own series: DC/26-27/0001, from 1 again every April, per GSTIN. The id has an
 * underscore, which a Settings series id cannot have, so the counters never meet.
 */
export const CHALLAN_SERIES = {
  id: DELIVERY_CHALLAN,
  pattern: 'DC/{FY}/',
  pad: 4,
  resetEachYear: true,
} as const satisfies Pick<Series, 'id' | 'pattern' | 'pad' | 'resetEachYear'>

export const CHALLAN_REASON_MAX = 200

/**
 * What the reason field starts with. Printed on the paper, so English like the rest of it.
 * `replaces`: the old order's number, and whether it was a size or colour exchange, not a fault.
 */
export function defaultChallanReason(
  replaces: { number: number; exchange: boolean } | null,
): string {
  if (!replaces) return 'Goods sent free of charge, not a sale'
  return replaces.exchange
    ? `Exchange for order #${replaces.number}, not a sale`
    : `Free replacement under warranty for order #${replaces.number}, not a sale`
}

/** The goods of a document, without shipping and fees. */
const goodsOf = (doc: DocumentSnapshot) => doc.lines.filter((l) => !l.charge)

/**
 * Each goods line's value before GST at its usual price. A free order's lines can be priced 0:
 * `listPrices` (the variant's price now, by order line id) stands in for those.
 */
function usualValues(doc: DocumentSnapshot, listPrices: ReadonlyMap<string, number>): number[] {
  return goodsOf(doc).map((l) => {
    const unit = l.unitPricePaise || (l.orderLineId ? (listPrices.get(l.orderLineId) ?? 0) : 0)
    const gross = unit * l.quantity
    return gross - inclusiveTax(gross, l.ratePercent)
  })
}

/** The declared value the dialog starts with: what the goods usually sell for, before GST. */
export const suggestedChallanValue = (
  doc: DocumentSnapshot,
  listPrices: ReadonlyMap<string, number>,
) => usualValues(doc, listPrices).reduce((a, v) => a + v, 0)

export type ChallanInput = {
  /** The order as a document (any kind): its parties, goods, HSN codes and seller are used. */
  base: DocumentSnapshot
  number: string
  issuedAt: Date
  reason: string
  /** The goods' total declared value before GST. */
  valuePaise: number
  listPrices: ReadonlyMap<string, number>
}

export function buildChallan(input: ChallanInput): ChallanSnapshot {
  const { base } = input
  const goods = goodsOf(base)
  const usual = usualValues(base, input.listPrices)
  // The declared value over the lines by usual value, or by units when nothing has a price.
  const values = allocatePaise(
    input.valuePaise,
    usual.some((v) => v > 0) ? usual : goods.map((l) => l.quantity),
  )
  const lines: DocumentLine[] = goods.map((l, i) => {
    const value = values[i] ?? 0
    return {
      ...l,
      unitPricePaise: Math.round(value / l.quantity),
      grossPaise: value,
      discountPaise: 0,
      taxablePaise: value,
      ratePercent: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: value,
    }
  })
  const totals = totalsOf(lines)
  // Where the goods go; printed only when they leave the consigner's state (rule 55(1)(viii)).
  const to = base.placeOfSupply
  const interState = to !== null && !sameState(to.code, base.seller.state?.code ?? null)
  return {
    ...base,
    kind: DELIVERY_CHALLAN,
    number: input.number,
    issuedAt: input.issuedAt.toISOString(),
    order: { ...base.order, paymentMethod: null, collectPaise: 0 },
    advance: null,
    original: null,
    reason: input.reason,
    discountLabel: null,
    placeOfSupply: interState ? to : null,
    interState,
    exportSupply: null,
    composition: false,
    customerPaid: null,
    inCurrency: null,
    lines,
    taxSummary: [],
    hsnSummary: summariseByHsn(lines),
    totals,
    amountInWords: amountInWords(totals.totalPaise),
    einvoice: null,
  }
}
