/** SOURCE OF TRUTH: tests for export invoices made in the customer's currency — WHAT: which orders, the figures adding up exactly, parcels, edits, credit notes, and every case that must fall back to rupees / WHY: owner and CA, 21 Dec 2026 */
import { CURRENCIES, type Currency } from '@commerce/money'
import { Font } from '@react-pdf/renderer'
import { describe, expect, it } from 'vitest'
import {
  type BuildDocumentInput,
  buildChallan,
  buildCreditNote,
  buildDocument,
  buildVoucher,
  currencyAmountInWords,
  type DocumentSnapshot,
  DocumentSnapshotSchema,
  defaultInvoiceSettings,
  editableOf,
  editChanges,
  formatCurrency,
  inCustomerCurrency,
  type OrderCurrencyInput,
  orderInCurrency,
  placeOf,
  type RupeeMoney,
  rebaseDocument,
  rebuildDocument,
  rupeeNote,
  usesCustomerCurrency,
} from '../src'
import { renderDocumentToBuffer } from '../src/pdf/render'
import { templateView } from '../src/templates/view'

type Item = { id: string; qty: number; paise: number; shown: number | null; rate?: number }
type Setup = {
  items: Item[]
  shipping?: number
  discount?: number
  adjustment?: number
  shownShipping?: number | null
  shownDiscount?: number | null
  currency?: string
  /** What the customer paid; also the total checkout showed unless `shownTotal` says otherwise. */
  paid: number
  shownTotal?: number
  settled?: number | null
  mode?: 'lut' | 'igst'
  placedAt?: string
  payments?: OrderCurrencyInput['payments']
}

const assets = { logo: null, signature: null }
const settings = defaultInvoiceSettings
const totalOf = (s: Setup) =>
  s.items.reduce((n, l) => n + l.qty * l.paise, 0) +
  (s.shipping ?? 0) -
  (s.discount ?? 0) +
  (s.adjustment ?? 0)

const moneyOf = (s: Setup): RupeeMoney => ({
  shippingPaise: s.shipping ?? 0,
  discountPaise: s.discount ?? 0,
  adjustmentPaise: s.adjustment ?? 0,
  totalPaise: totalOf(s),
  quantities: new Map(s.items.map((l) => [l.id, l.qty])),
})

const inputOf = (s: Setup): OrderCurrencyInput => ({
  order: moneyOf(s),
  lines: s.items.map((l) => ({ id: l.id, unitPricePaise: l.paise, shownMinor: l.shown })),
  shown: {
    currency: s.currency ?? 'GBP',
    totalMinor: s.shownTotal ?? s.paid,
    shippingMinor: s.shownShipping ?? null,
    discountMinor: s.shownDiscount ?? null,
  },
  payments: s.payments ?? [
    { currency: s.currency ?? 'GBP', amountPaise: totalOf(s), amountMinor: s.paid },
  ],
  parcels: [],
  parcelAt: null,
})

function bookedDoc(s: Setup): DocumentSnapshot {
  const input: BuildDocumentInput = {
    kind: 'tax_invoice',
    number: 'EXP/26-27/0009',
    issuedAt: new Date('2026-12-23T10:00:00Z'),
    order: {
      id: 'o1',
      number: 3001,
      placedAt: new Date(s.placedAt ?? '2026-12-22T09:00:00Z'),
      paymentMethod: 'Razorpay',
      collectPaise: 0,
      shippingPaise: s.shipping ?? 0,
      discountPaise: s.discount ?? 0,
      paymentAdjustmentPaise: s.adjustment ?? 0,
      paymentAdjustmentLabel: null,
      totalPaise: totalOf(s),
      taxBreakdown: null,
    },
    lines: s.items.map((l) => ({
      title: `Item ${l.id}`,
      variantTitle: null,
      sku: null,
      quantity: l.qty,
      unitPricePaise: l.paise,
      hsn: '8471',
      ratePercent: l.rate ?? 18,
      orderLineId: l.id,
    })),
    seller: {
      name: 'Acme Exports',
      gstin: '06AAPFU0939F1ZX',
      address: ['1 Main Road'],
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
      mode: s.mode ?? 'lut',
      country: 'GB',
      countryName: 'United Kingdom',
      lutNumber: 'AD0601230000001',
      endorsement: 'SUPPLY MEANT FOR EXPORT',
      portCode: null,
      shippingBillNumber: null,
      shippingBillDate: null,
      currency: null,
      exchangeRate: null,
    },
  }
  return buildDocument(input)
}

/** What plugin-gst-invoices `settledInvoice` does, without its database reads. */
function invoiceOf(s: Setup, over: Partial<OrderCurrencyInput> = {}): DocumentSnapshot {
  const booked = bookedDoc(s)
  const rupees = rebaseDocument(booked, s.settled ?? booked.totals.totalPaise)
  const money = orderInCurrency({ ...inputOf(s), ...over })
  const made = money && inCustomerCurrency(rupees, booked, money, s.settled != null)
  return made ?? rupees
}

/** Lines, tax rows and totals of the printed figures agree to the minor unit. */
function expectAddsUp(doc: DocumentSnapshot, total: number) {
  const f = doc.inCurrency
  if (!f) throw new Error('stayed in rupees')
  const sum = (pick: (l: DocumentSnapshot['lines'][number]) => number) =>
    f.lines.reduce((n, l) => n + pick(l), 0)
  expect(f.totals.totalPaise).toBe(total)
  expect(sum((l) => l.totalPaise)).toBe(total)
  expect(sum((l) => l.grossPaise) - sum((l) => l.discountPaise)).toBe(total)
  expect(f.totals.taxablePaise + f.totals.taxPaise).toBe(total)
  for (const rows of [f.taxSummary, f.hsnSummary]) {
    expect(rows.reduce((n, r) => n + r.taxablePaise + r.igstPaise, 0)).toBe(total)
  }
  for (const l of f.lines) {
    expect(Number.isInteger(l.totalPaise)).toBe(true)
    expect(l.grossPaise - l.discountPaise).toBe(l.totalPaise)
    expect(l.taxablePaise + l.igstPaise).toBe(l.totalPaise)
  }
}

/** £95.70 mouse, £28.12 delivery, £0.83 off: £122.99, which came in as ₹14,445.41. */
const mouse: Setup = {
  items: [{ id: 'a', qty: 1, paise: 11_49_900, shown: 9_570 }],
  shipping: 3_38_100,
  shownShipping: 2_812,
  discount: 10_000,
  shownDiscount: 83,
  paid: 12_299,
  settled: 14_44_541,
}

describe('an export invoice in the customer’s currency', () => {
  it('prints what the customer paid, with the rupee total and rate on one line', () => {
    const doc = invoiceOf(mouse)
    expectAddsUp(doc, 12_299)
    const view = templateView({ doc, settings, assets })
    expect(view.doc.lines.map((l) => l.grossPaise)).toEqual([9_570, 2_812])
    expect(view.doc.lines[0]?.discountPaise).toBe(83)
    expect(view.money(view.doc.totals.totalPaise)).toBe('£122.99')
    expect(view.label('total')).toBe('Total (GBP)')
    expect(view.rupeeNote).toBe('Total in rupees ₹14,445.41 (1 GBP = ₹117.4519)')
    expect(view.doc.amountInWords).toBe(
      'Pounds Sterling One Hundred Twenty Two and Ninety Nine Pence Only',
    )
    expect(view.meta.map((m) => m.label)).not.toContain('Customer paid')
  })

  it('leaves every rupee figure as it was', () => {
    const booked = bookedDoc(mouse)
    const { inCurrency, ...rest } = invoiceOf(mouse)
    expect(inCurrency?.currency).toBe('GBP')
    expect(rest).toEqual(rebaseDocument(booked, 14_44_541))
  })

  it('says the rupees are the order’s own until the gateway has said', () => {
    expect(rupeeNote(invoiceOf({ ...mouse, settled: null }))).toBe(
      'Order value in rupees ₹14,780.00 (1 GBP = ₹120.1724)',
    )
  })

  it('is for exports placed from 22 Dec 2026 in India, tax invoices only', () => {
    const at = (placedAt: string) => usesCustomerCurrency(bookedDoc({ ...mouse, placedAt }))
    expect(at('2026-12-21T18:29:59.999Z')).toBe(false)
    expect(at('2026-12-21T18:30:00Z')).toBe(true)
    const doc = bookedDoc(mouse)
    expect(usesCustomerCurrency({ ...doc, exportSupply: null })).toBe(false)
    expect(usesCustomerCurrency({ ...doc, kind: 'packing_slip' })).toBe(false)
  })

  it('parses and prints an older snapshot as before', () => {
    const old = {
      ...rebaseDocument(bookedDoc(mouse), 14_44_541),
      customerPaid: { currency: 'GBP', amountMinor: 12_299, settled: true },
    }
    const doc = DocumentSnapshotSchema.parse(JSON.parse(JSON.stringify(old)))
    expect(doc).toEqual(old)
    const view = templateView({ doc, settings, assets })
    expect(view.doc).toBe(doc)
    expect(view.money(doc.totals.totalPaise)).toBe('₹14,445.41')
    expect(view.label('total')).toBe('Total')
    expect(view.rupeeNote).toBeNull()
    expect(view.meta).toContainEqual({ label: 'Customer paid', value: '£122.99' })
  })

  it('survives being stored', () => {
    const doc = invoiceOf(mouse)
    expect(DocumentSnapshotSchema.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  })
})

describe('the figures add up', () => {
  const pads = { id: 'b', qty: 3, paise: 1_49_900, shown: 1_247 }

  it('puts what rounding leaves on delivery: prices stay what the shopper saw', () => {
    const s = { ...mouse, items: [...mouse.items, pads], paid: 16_045, settled: 18_80_000 }
    const doc = invoiceOf(s)
    expectAddsUp(doc, 16_045)
    expect(doc.inCurrency?.lines.map((l) => l.unitPricePaise)).toEqual([9_570, 1_247, 2_817])
  })

  it('with free delivery, moves a line of one unit, else the last line', () => {
    const free = { ...mouse, shipping: 0, discount: 0 }
    const one = invoiceOf({ ...free, items: [...mouse.items, pads], paid: 13_312 })
    expectAddsUp(one, 13_312)
    expect(one.inCurrency?.lines.map((l) => l.grossPaise)).toEqual([9_571, 3_741])
    const many = invoiceOf({ ...free, items: [pads], paid: 3_740 })
    expectAddsUp(many, 3_740)
    expect(many.inCurrency?.lines).toHaveLength(1)
  })

  it('takes a payment fee and a payment discount at the rate paid', () => {
    const fee = invoiceOf({ ...mouse, adjustment: 50_000, paid: 12_715 })
    expectAddsUp(fee, 12_715)
    expect(fee.inCurrency?.lines).toHaveLength(3)
    const off = invoiceOf({ ...mouse, adjustment: -50_000, paid: 11_883 })
    expectAddsUp(off, 11_883)
    expect(off.inCurrency?.totals.discountPaise).toBeGreaterThan(400)
  })

  it.each([
    ['JPY', 23_456, '¥23,456', 'Japanese Yen Twenty Three Thousand Four Hundred Fifty Six Only'],
    [
      'KWD',
      53_125,
      'KWD\u00a053.125',
      'Kuwaiti Dinars Fifty Three and One Hundred Twenty Five Fils Only',
    ],
  ])('counts %s in its own decimals', (currency, paid, total, words) => {
    const doc = invoiceOf({
      items: [{ id: 'a', qty: 1, paise: 11_49_900, shown: null }],
      shipping: 3_38_100,
      currency,
      paid,
    })
    expectAddsUp(doc, paid)
    const view = templateView({ doc, settings, assets })
    expect(view.money(view.doc.totals.totalPaise)).toBe(total)
    expect(view.doc.amountInWords).toBe(words)
  })

  it('rates a yen, worth less than a rupee, to six decimals', () => {
    const doc = invoiceOf({ ...mouse, currency: 'JPY', paid: 24_600, shownTotal: 1 })
    expect(rupeeNote(doc)).toBe('Total in rupees ₹14,445.41 (1 JPY = ₹0.587212)')
  })

  it('takes an edited order at the rate it was paid at, in full or after a refund', () => {
    // An item added since: it has no price from checkout, and the difference was paid too.
    const items = [...mouse.items, { ...pads, shown: null }]
    const more = { ...mouse, items, shownTotal: 12_299, paid: 16_041 }
    expectAddsUp(invoiceOf(more), 16_041)
    // One of two taken off and refunded: the invoice bills what is left.
    const two = { ...mouse, items: [{ id: 'a', qty: 1, paise: 11_49_900, shown: 9_570 }] }
    const payments = [{ currency: 'GBP', amountPaise: 26_27_900, amountMinor: 21_869 }]
    const less = invoiceOf({ ...two, shownTotal: 21_869, payments })
    expectAddsUp(less, Math.round((14_78_000 * 21_869) / 26_27_900))
  })

  it('holds over many amounts, quantities and roundings', () => {
    for (let n = 1; n < 400; n++) {
      const items = [
        { id: 'a', qty: 1 + (n % 4), paise: 99_900 + n * 1_013, shown: null as number | null },
        { id: 'b', qty: 1 + (n % 3), paise: 45_000 + n * 77, shown: null as number | null },
      ]
      const base: Setup = {
        items,
        shipping: n % 2 ? 2_00_000 + n : 0,
        discount: n % 3 ? n * 101 : 0,
        paid: 0,
        mode: n % 2 ? 'igst' : 'lut',
      }
      const rate = 0.0083 + n / 1e6
      const s = {
        ...base,
        items: items.map((l) => ({ ...l, shown: Math.round(l.paise * rate) })),
        shownShipping: Math.round((base.shipping ?? 0) * rate),
        shownDiscount: Math.round((base.discount ?? 0) * rate),
        paid: Math.round(totalOf(base) * rate),
        settled: Math.round(totalOf(base) * 0.977),
      }
      expectAddsUp(invoiceOf(s), s.paid)
    }
  })
})

describe('IGST paid on the export', () => {
  it('takes the tax out of the foreign amount as out of the rupees', () => {
    const doc = invoiceOf({ ...mouse, mode: 'igst' })
    expectAddsUp(doc, 12_299)
    expect(doc.inCurrency?.totals.igstPaise).toBe(Math.round((12_299 * 18) / 118))
    const rate = 14_44_541 / 12_299
    const drift = (doc.inCurrency?.totals.igstPaise ?? 0) * rate - doc.totals.igstPaise
    expect(Math.abs(drift)).toBeLessThan(rate)
  })

  it('stays in rupees when goods of several rates make the two taxes disagree', () => {
    const items = [...mouse.items, { id: 'book', qty: 1, paise: 8_00_000, shown: 6_658, rate: 5 }]
    const s = { ...mouse, items, mode: 'igst' as const, paid: 18_957, settled: 20_00_000 }
    expect(invoiceOf(s).inCurrency).toBeUndefined()
    // Under LUT there is no tax to disagree about.
    expectAddsUp(invoiceOf({ ...s, mode: 'lut' }), 18_957)
  })
})

describe('parcels', () => {
  it('each takes its share, and they add up to what was paid', () => {
    const items = [
      { id: 'a', qty: 2, paise: 5_74_950, shown: 4_785 },
      { id: 'b', qty: 1, paise: 3_00_000, shown: 2_497 },
    ]
    const s: Setup = {
      items,
      shipping: 1_00_001,
      shownShipping: 832,
      discount: 10_001,
      shownDiscount: 83,
      paid: 12_816,
    }
    const parcels: RupeeMoney[] = [
      {
        shippingPaise: 39_655,
        discountPaise: 3_966,
        adjustmentPaise: 0,
        totalPaise: 6_10_639,
        quantities: new Map([['a', 1]]),
      },
      {
        shippingPaise: 60_346,
        discountPaise: 6_035,
        adjustmentPaise: 0,
        totalPaise: 9_29_261,
        quantities: new Map([
          ['a', 1],
          ['b', 1],
        ]),
      },
    ]
    expect(parcels.reduce((n, p) => n + p.totalPaise, 0)).toBe(totalOf(s))
    const docs = parcels.map((p, parcelAt) => {
      const part: Setup = {
        ...s,
        items: items.flatMap((l) => {
          const qty = p.quantities.get(l.id) ?? 0
          return qty ? [{ ...l, qty }] : []
        }),
        shipping: p.shippingPaise,
        discount: p.discountPaise,
      }
      return invoiceOf(part, { ...inputOf(s), parcels, parcelAt })
    })
    const totals = docs.map((d) => d.inCurrency?.totals.totalPaise ?? 0)
    for (const [i, d] of docs.entries()) expectAddsUp(d, totals[i] ?? 0)
    expect(totals[0]).toBeGreaterThan(0)
    expect((totals[0] ?? 0) + (totals[1] ?? 0)).toBe(12_816)
    // Units in no live parcel: the shares could not add up, so rupees.
    expect(orderInCurrency({ ...inputOf(s), parcels: parcels.slice(0, 1), parcelAt: 0 })).toBeNull()
  })
})

describe('stays in rupees rather than print a wrong number', () => {
  const total = totalOf(mouse)
  const paidBy = (payments: OrderCurrencyInput['payments']) =>
    invoiceOf({ ...mouse, payments }).inCurrency
  const gbp = (amountPaise: number, amountMinor: number | null) => ({
    currency: 'GBP',
    amountPaise,
    amountMinor,
  })

  it.each([
    [
      'a gift card beside it',
      [gbp(total - 78_000, 11_650), { currency: 'INR', amountPaise: 78_000, amountMinor: null }],
    ],
    [
      'two currencies',
      [gbp(total - 78_000, 11_650), { currency: 'USD', amountPaise: 78_000, amountMinor: 900 }],
    ],
    ['paid in rupees', [{ currency: 'INR', amountPaise: total, amountMinor: null }]],
    ['only a deposit paid', [gbp(3_00_000, 2_496)]],
    ['no foreign amount recorded', [gbp(total, null)]],
    [
      'a currency we cannot format',
      [{ currency: 'KRW', amountPaise: total, amountMinor: 24_000_000 }],
    ],
    ['nothing paid', []],
  ])('%s', (_name, payments) => {
    expect(paidBy(payments)).toBeUndefined()
  })

  it('two payments in one currency are one amount', () => {
    const doc = invoiceOf({
      ...mouse,
      payments: [gbp(3_00_000, 2_496), gbp(total - 3_00_000, 9_803)],
    })
    expectAddsUp(doc, 12_299)
  })
})

describe('after it is issued', () => {
  const issued = invoiceOf(mouse)
  const saved = (edit: (f: ReturnType<typeof editableOf>) => void, doc = issued) => {
    const form = editableOf(doc)
    edit(form)
    const r = rebuildDocument(doc, form)
    if (!r.ok) throw new Error(r.reason)
    return r.doc
  }

  it('a corrected buyer leaves the figures alone', () => {
    const doc = saved((f) => {
      f.buyer.name = 'Samuel Jones'
    })
    expect(doc.inCurrency).toEqual(issued.inCurrency)
  })

  it('a corrected amount moves both, at the rate it was issued with', () => {
    const doc = saved((f) => {
      f.lines[0] = { quantity: 1, unitPricePaise: 10_00_000, discountPaise: 50_000 }
    })
    const rate = 14_44_541 / 12_299
    const total = Math.round((10_00_000 - 50_000 + 2_94_641) / rate)
    expect(doc.totals.totalPaise).toBe(12_44_641)
    expectAddsUp(doc, total)
    expect(doc.inCurrency?.lines[0]?.orderLineId).toBe('a')
    expect(rupeeNote(doc)).toContain('(1 GBP = ₹117.4')
    expect(editChanges(issued, doc)).toContain(
      `Printed total: £122.99 → ${formatCurrency(total, 'GBP')}`,
    )
  })

  it('a removed item leaves the other line with its own order line', () => {
    const two = invoiceOf({
      ...mouse,
      items: [...mouse.items, { id: 'b', qty: 2, paise: 1_00_000, shown: 832 }],
      paid: 13_963,
      settled: 16_40_000,
    })
    const doc = saved((f) => {
      f.lines[0] = { quantity: 0, unitPricePaise: 0, discountPaise: 0 }
    }, two)
    expectAddsUp(doc, doc.inCurrency?.totals.totalPaise ?? 0)
    expect(doc.inCurrency?.lines.map((l) => l.orderLineId)).toEqual(['b', undefined])
  })

  it('leaves an edited rupee invoice without a foreign side', () => {
    const rupees = rebaseDocument(bookedDoc(mouse), 14_44_541)
    const doc = saved((f) => {
      f.charges[0] = { amountPaise: 1_00_000 }
    }, rupees)
    expect('inCurrency' in doc).toBe(false)
  })

  const credit = (amountPaise: number, wholeCurrency?: boolean) =>
    buildCreditNote({
      invoice: issued,
      number: 'CN/1',
      issuedAt: new Date('2026-12-24T10:00:00Z'),
      amountPaise,
      reason: 'Returned',
      wholeCurrency,
    })

  it('credits the whole invoice in its own currency, a part of it in rupees', () => {
    const full = credit(14_78_000)
    expect(full.inCurrency?.totals.totalPaise).toBe(12_299)
    expect(templateView({ doc: full, settings, assets }).rupeeNote).toContain('₹14,445.41')
    const part = credit(5_00_000)
    expect(part.inCurrency).toBeNull()
    expect(templateView({ doc: part, settings, assets }).money(5_00_000)).toBe('₹5,000.00')
    // ₹14,600 of the order's ₹14,780 went back: all of the rupee invoice, not all of the £122.99.
    expect(credit(14_60_000, false).inCurrency).toBeNull()
  })

  it('keeps vouchers and challans in rupees', () => {
    const voucher = buildVoucher({
      base: issued,
      kind: 'receipt_voucher',
      number: 'RV/1',
      issuedAt: new Date('2026-12-23T10:00:00Z'),
      amountPaise: 14_78_000,
    })
    expect(voucher.inCurrency).toBeNull()
    expect(templateView({ doc: voucher, settings, assets }).money(14_78_000)).toBe('₹14,780.00')
    const challan = buildChallan({
      base: issued,
      number: 'DC/1',
      issuedAt: new Date('2026-12-23T10:00:00Z'),
      reason: 'Replacement',
      valuePaise: 100,
      listPrices: new Map(),
    })
    expect(challan.inCurrency).toBeNull()
  })

  it('shows a pre-order’s advance in the same currency', () => {
    const doc = {
      ...issued,
      advance: { number: 'RV/1', issuedAt: issued.issuedAt, amountPaise: 14_78_000 },
    }
    if (doc.inCurrency) doc.inCurrency = { ...doc.inCurrency, advanceMinor: 12_299 }
    expect(templateView({ doc, settings, assets }).doc.advance?.amountPaise).toBe(12_299)
  })
})

describe('printing currencies', () => {
  it('names the country of a dollar, and prints the code where a sign would mislead', () => {
    expect(formatCurrency(12_299, 'USD')).toBe('$122.99')
    expect(formatCurrency(12_299, 'AUD')).toBe('A$122.99')
    expect(formatCurrency(12_299, 'EUR')).toBe('€122.99')
    expect(formatCurrency(1_23_456_789, 'AED')).toBe('AED\u00a01,234,567.89')
    expect(formatCurrency(12_299, 'BDT')).toBe('BDT\u00a0122.99')
    expect(formatCurrency(-5, 'GBP')).toBe('-£0.05')
  })

  it('drops a long sign in narrow columns, never on the totals', () => {
    const viewOf = (currency: string) =>
      templateView({ doc: invoiceOf({ ...mouse, currency }), settings, assets })
    expect(viewOf('GBP').cell(9_570)).toBe('£95.70')
    expect(viewOf('AED').cell(9_570)).toBe('95.70')
    expect(viewOf('AUD').cell(9_570)).toBe('95.70')
    expect(viewOf('AED').money(9_570)).toBe('AED\u00a095.70')
  })

  it('counts in millions, not lakh', () => {
    expect(currencyAmountInWords(1_250_000_05, 'USD')).toBe(
      'US Dollars One Million Two Hundred Fifty Thousand and Five Cents Only',
    )
  })

  it('every amount is made of characters each invoice font has', async () => {
    await renderDocumentToBuffer({ doc: invoiceOf(mouse), settings, assets })
    const texts = (Object.keys(CURRENCIES) as Currency[]).map((c) => formatCurrency(1_234_567, c))
    const chars = [...new Set([...texts.join(''), '−'])]
    for (const family of ['Invoice Inter', 'Invoice Noto Sans', 'Invoice Geist']) {
      for (const fontWeight of [400, 600, 700]) {
        await Font.load({ fontFamily: family, fontWeight })
        const font = Font.getFont({ fontFamily: family, fontWeight })?.data as unknown as {
          hasGlyphForCodePoint: (c: number) => boolean
        }
        const missing = chars.filter(
          // The rupee sign falls back to the Devanagari font in the stack.
          (c) => c !== '₹' && !font.hasGlyphForCodePoint(c.codePointAt(0) ?? 0),
        )
        expect(missing, `${family} ${fontWeight}`).toEqual([])
      }
    }
  })

  it('draws in every template and paper size', async () => {
    for (const template of ['classic', 'minimal', 'compact', 'polish', 'polish-right'] as const) {
      for (const paper of ['A4', 'A5'] as const) {
        const pdf = await renderDocumentToBuffer({
          doc: invoiceOf(mouse),
          settings: { ...settings, template, paper },
          assets,
        })
        expect(new TextDecoder().decode(pdf.slice(0, 5)), `${template} ${paper}`).toBe('%PDF-')
      }
    }
  }, 60_000)
})
