/** SOURCE OF TRUTH: tests for invoices of orders paid in another currency — WHAT: order #2575's figures (lines add up to the gateway's ₹14,446, "Customer paid £122.99"), a rupee order unchanged, and the fallback while the gateway has not said / WHY: owner, 11 Dec 2026 */
import { describe, expect, it } from 'vitest'
import {
  type BuildDocumentInput,
  buildDocument,
  customerPaidText,
  type DocumentSnapshot,
  defaultInvoiceSettings,
  foreignSettlement,
  placeOf,
  rebaseDocument,
  type SettlementPayment,
} from '../src'
import { templateView } from '../src/templates/view'

/** Order #2575 as booked from India prices: two items and shipping, ₹14,780, export under LUT. */
const order2575: BuildDocumentInput = {
  kind: 'tax_invoice',
  number: 'EXP/26-27/0001',
  issuedAt: new Date('2026-12-10T10:00:00Z'),
  order: {
    id: 'o2575',
    number: 2575,
    placedAt: new Date('2026-12-10T09:00:00Z'),
    paymentMethod: 'Razorpay',
    collectPaise: 0,
    shippingPaise: 1_00_000,
    discountPaise: 0,
    paymentAdjustmentPaise: 0,
    paymentAdjustmentLabel: null,
    totalPaise: 14_78_000,
    taxBreakdown: null,
  },
  lines: [
    {
      title: 'Glasspad',
      variantTitle: 'Black',
      sku: 'GP',
      quantity: 1,
      unitPricePaise: 6_99_000,
      hsn: '9608',
      ratePercent: 18,
    },
    {
      title: 'Mouse skates',
      variantTitle: null,
      sku: 'MS',
      quantity: 2,
      unitPricePaise: 3_39_500,
      hsn: '3926',
      ratePercent: 18,
    },
  ],
  seller: {
    name: 'Wmr Retail Private Limited',
    gstin: '06AAPFU0939F1ZX',
    address: ['14 Sector 29', 'Gurugram, Haryana, 122001'],
    state: placeOf('HR'),
    email: null,
    phone: null,
  },
  buyer: {
    name: 'Sam Jones',
    gstin: null,
    address: ['London'],
    state: null,
    email: null,
    phone: null,
  },
  shipTo: null,
  placeOfSupply: null,
  defaultHsn: '',
  hsnDigits: 4,
  fallbackRatePercent: 18,
  exportSupply: {
    mode: 'lut',
    country: 'GB',
    countryName: 'United Kingdom',
    lutNumber: 'AD0601230000001',
    endorsement:
      'SUPPLY MEANT FOR EXPORT UNDER LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX',
    portCode: null,
    shippingBillNumber: null,
    shippingBillDate: null,
    currency: null,
    exchangeRate: null,
  },
}

const razorpay = (settled: number | null): SettlementPayment => ({
  currency: 'GBP',
  amountPaise: 14_78_000,
  amountMinor: 12_299,
  settledBasePaise: settled,
})

/** What orderSnapshot does with the payments (plugin-gst-invoices `settledInRupees`). */
function settle(doc: DocumentSnapshot, payments: SettlementPayment[]): DocumentSnapshot {
  const found = foreignSettlement(payments, doc.totals.totalPaise, 14_78_000)
  if (!found) return doc
  const rebased = found.targetPaise === null ? doc : rebaseDocument(doc, found.targetPaise)
  return { ...rebased, customerPaid: found.customerPaid }
}

describe('invoice of an order paid in another currency', () => {
  it('order #2575: the lines add up to the ₹14,446 Razorpay credited, at 0% IGST', () => {
    const doc = settle(buildDocument(order2575), [razorpay(14_44_600)])
    expect(doc.lines.reduce((n, l) => n + l.totalPaise, 0)).toBe(14_44_600)
    expect(doc.totals).toMatchObject({
      totalPaise: 14_44_600,
      taxablePaise: 14_44_600,
      taxPaise: 0,
    })
    expect(doc.taxSummary.reduce((n, r) => n + r.taxablePaise, 0)).toBe(14_44_600)
    expect(doc.hsnSummary.reduce((n, r) => n + r.taxablePaise, 0)).toBe(14_44_600)
    for (const l of doc.lines) expect(l.grossPaise - l.discountPaise).toBe(l.totalPaise)
    // Shipping keeps its share: ₹1,000 of ₹14,780 is ₹977.40 of ₹14,446.
    expect(doc.lines.find((l) => l.charge)?.totalPaise).toBe(97_740)
    expect(doc.amountInWords).toContain('Fourteen Thousand Four Hundred')
    expect(doc.customerPaid).toEqual({ currency: 'GBP', amountMinor: 12_299, settled: true })
    expect(
      customerPaidText(doc.customerPaid ?? { currency: 'GBP', amountMinor: 0, settled: false }),
    ).toBe('£122.99')
    const view = templateView({
      doc,
      settings: defaultInvoiceSettings,
      assets: { logo: null, signature: null },
    })
    expect(view.meta).toContainEqual({ label: 'Customer paid', value: '£122.99' })
  })

  it('keeps the booked figures and says what the customer paid while the gateway has not said', () => {
    const doc = settle(buildDocument(order2575), [razorpay(null)])
    expect(doc.totals.totalPaise).toBe(14_78_000)
    expect(doc.customerPaid).toEqual({ currency: 'GBP', amountMinor: 12_299, settled: false })
  })

  it('leaves an order paid in rupees as it was', () => {
    const built = buildDocument(order2575)
    const rupees = settle(built, [
      { currency: 'INR', amountPaise: 14_78_000, amountMinor: null, settledBasePaise: null },
    ])
    expect(rupees).toBe(built)
    expect(rupees.customerPaid).toBeUndefined()
  })

  it('counts a rupee gift card at its own amount beside the foreign payment', () => {
    const found = foreignSettlement(
      [
        { currency: 'INR', amountPaise: 78_000, amountMinor: null, settledBasePaise: null },
        { ...razorpay(13_70_000), amountPaise: 14_00_000 },
      ],
      14_78_000,
      14_78_000,
    )
    expect(found?.targetPaise).toBe(14_48_000)
  })

  it('gives a parcel its share of the base and of what the customer paid', () => {
    const found = foreignSettlement([razorpay(14_44_600)], 7_39_000, 14_78_000)
    expect(found?.targetPaise).toBe(7_22_300)
    expect(found?.customerPaid.amountMinor).toBe(6_150)
  })
})
