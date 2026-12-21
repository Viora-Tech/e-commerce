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

/** Order #2575 as booked from India prices: a ₹11,499 mouse, ₹100 off, ₹3,381 delivery. */
const mouse = {
  title: 'Mouse',
  variantTitle: 'Black',
  sku: 'M',
  quantity: 1,
  unitPricePaise: 11_49_900,
  hsn: '847160',
  ratePercent: 18,
}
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
    shippingPaise: 3_38_100,
    discountPaise: 10_000,
    paymentAdjustmentPaise: 0,
    paymentAdjustmentLabel: null,
    totalPaise: 14_78_000,
    taxBreakdown: null,
  },
  lines: [mouse],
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
function settle(doc: DocumentSnapshot, payments: SettlementPayment[], orderPaise = 14_78_000) {
  const found = foreignSettlement(payments, doc.totals.totalPaise, orderPaise)
  if (!found) return doc
  const rebased = rebaseDocument(doc, found.targetPaise ?? doc.totals.totalPaise)
  return { ...rebased, customerPaid: found.customerPaid }
}

/** #2575 with other lines or money; the total follows. */
function booked(
  lines: BuildDocumentInput['lines'],
  money: { shippingPaise: number; discountPaise: number },
  mode: 'lut' | 'igst' = 'lut',
): DocumentSnapshot {
  const goods = lines.reduce((n, l) => n + l.quantity * l.unitPricePaise, 0)
  const { exportSupply } = order2575
  return buildDocument({
    ...order2575,
    lines,
    order: {
      ...order2575.order,
      ...money,
      totalPaise: goods + money.shippingPaise - money.discountPaise,
    },
    exportSupply: exportSupply ? { ...exportSupply, mode } : null,
  })
}

const goodsOf = (doc: DocumentSnapshot) =>
  doc.lines.filter((l) => !l.charge).map((l) => l.totalPaise)
const deliveryOf = (doc: DocumentSnapshot) => doc.lines.find((l) => l.charge)?.totalPaise

/** Every total, summary and line of the document agrees to the paisa. */
function expectAddsUp(doc: DocumentSnapshot, total: number) {
  const sum = (pick: (l: DocumentSnapshot['lines'][number]) => number) =>
    doc.lines.reduce((n, l) => n + pick(l), 0)
  expect(sum((l) => l.totalPaise)).toBe(total)
  expect(doc.totals.totalPaise).toBe(total)
  expect(doc.totals.taxablePaise + doc.totals.taxPaise).toBe(total)
  for (const rows of [doc.taxSummary, doc.hsnSummary]) {
    expect(rows.reduce((n, r) => n + r.taxablePaise, 0)).toBe(doc.totals.taxablePaise)
    expect(rows.reduce((n, r) => n + r.igstPaise, 0)).toBe(doc.totals.igstPaise)
  }
  for (const l of doc.lines) {
    expect(l.totalPaise).toBeGreaterThan(0)
    expect(l.grossPaise - l.discountPaise).toBe(l.totalPaise)
    expect(l.taxablePaise + l.igstPaise + l.cgstPaise + l.sgstPaise).toBe(l.totalPaise)
  }
}

describe('invoice of an order paid in another currency', () => {
  it('order #2575: the mouse stays ₹11,499 and delivery is what is left of ₹14,445.41', () => {
    const doc = settle(buildDocument(order2575), [razorpay(14_44_541)])
    expect(goodsOf(doc)).toEqual([11_49_900])
    expect(deliveryOf(doc)).toBe(2_94_641)
    expectAddsUp(doc, 14_44_541)
    expect(doc.totals).toMatchObject({ taxPaise: 0, discountPaise: 0 })
    expect(doc.lines[0]?.unitPricePaise).toBe(11_49_900)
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

  it('charges IGST inside each line’s new total when the export pays it', () => {
    const built = booked([mouse], { shippingPaise: 3_38_100, discountPaise: 10_000 }, 'igst')
    const doc = settle(built, [razorpay(14_44_541)])
    expect(goodsOf(doc)).toEqual([11_49_900])
    expectAddsUp(doc, 14_44_541)
    // 18/118 of the whole amount; each line its share of that, as checkout splits it.
    expect(doc.totals.igstPaise).toBe(Math.round((14_44_541 * 18) / 118))
    expect(Math.abs((doc.lines[0]?.igstPaise ?? 0) - (11_49_900 * 18) / 118)).toBeLessThan(1)
  })

  it('puts a payment that converted to more than booked on delivery', () => {
    const doc = settle(buildDocument(order2575), [razorpay(15_00_000)])
    expect(goodsOf(doc)).toEqual([11_49_900])
    expect(deliveryOf(doc)).toBe(3_50_100)
  })

  it('shares the difference over the products when delivery was free, up or down', () => {
    const lines = [mouse, { ...mouse, title: 'Pad', unitPricePaise: 3_33_333, quantity: 3 }]
    const built = booked(lines, { shippingPaise: 0, discountPaise: 50_000 })
    const goods = 11_49_900 + 9_99_999
    for (const received of [20_00_001, 23_45_677]) {
      const doc = rebaseDocument(built, received)
      expect(deliveryOf(doc)).toBeUndefined()
      expectAddsUp(doc, received)
      expect(Math.abs((goodsOf(doc)[0] ?? 0) - (11_49_900 * received) / goods)).toBeLessThan(1)
      expect(doc.lines[1]?.quantity).toBe(3)
    }
  })

  it('leaves the delivery line out when a big discount eats more than delivery', () => {
    const built = booked([mouse], { shippingPaise: 50_000, discountPaise: 3_00_000 })
    const doc = rebaseDocument(built, 8_80_001)
    expect(doc.lines).toHaveLength(1)
    expect(goodsOf(doc)).toEqual([8_80_001])
    expectAddsUp(doc, 8_80_001)
    // Exactly the products' price: a delivery line of ₹0 is no line either.
    expect(rebaseDocument(built, 11_49_900).lines).toHaveLength(1)
  })

  it('keeps each rate’s tax right over mixed rates', () => {
    const lines = [
      mouse,
      { ...mouse, title: 'Book', hsn: '4901', ratePercent: 5, unitPricePaise: 5_00_000 },
    ]
    const built = booked(lines, { shippingPaise: 3_38_100, discountPaise: 0 }, 'igst')
    const doc = rebaseDocument(built, 19_00_007)
    expectAddsUp(doc, 19_00_007)
    const five = doc.taxSummary.find((r) => r.ratePercent === 5)
    expect(five?.igstPaise).toBe(Math.round((5_00_000 * 5) / 105))
  })

  it('shows the product at its own price while the gateway has not said', () => {
    const doc = settle(buildDocument(order2575), [razorpay(null)])
    expect(doc.totals.totalPaise).toBe(14_78_000)
    expect(goodsOf(doc)).toEqual([11_49_900])
    expect(deliveryOf(doc)).toBe(3_28_100)
    expect(doc.customerPaid).toEqual({ currency: 'GBP', amountMinor: 12_299, settled: false })
  })

  it('leaves an order paid in rupees as it was', () => {
    const built = buildDocument(order2575)
    const rupees = settle(built, [
      { currency: 'INR', amountPaise: 14_78_000, amountMinor: null, settledBasePaise: null },
    ])
    expect(rupees).toBe(built)
    expect(goodsOf(built)).toEqual([11_39_900])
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
