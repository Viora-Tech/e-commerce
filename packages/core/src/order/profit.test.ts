/** SOURCE OF TRUTH: order profit maths tests — WHAT: pure profit calculation cases / WHY: guards the money maths */
import { describe, expect, it } from 'vitest'
import {
  allocateProfit,
  computeOrderProfit,
  conversionDifference,
  defaultProfitCosts,
  estimatedGst,
  feeOn,
  gstInsideTotal,
  methodRateIdOf,
  NO_STORE_GST,
  type ParcelCost,
  type PaymentMethodDetail,
  type ProfitInput,
  type ProfitPayment,
  parseProfitCosts,
  paymentFee,
  paymentReceived,
  refundedOnRecord,
  STANDARD_METHOD_FEES,
  settledBaseOf,
  unitsBackInStock,
  withProfitCosts,
} from './profit'

/** A captured payment with no fee reported and no method known, unless given. */
const paid = (
  provider: string,
  amountPaise: number,
  over: Partial<ProfitPayment> = {},
): ProfitPayment => ({
  provider,
  amountPaise,
  feePaise: null,
  feeTaxPaise: null,
  method: null,
  ...over,
})

/** A parcel with real costs, unless given. */
const parcel = (over: Partial<ParcelCost> = {}): ParcelCost => ({
  packingPaise: 0,
  packingEstimated: false,
  packingMissing: false,
  courierPaise: 0,
  courierEstimated: false,
  ...over,
})

/**
 * ₹1,180 incl. 18% GST (₹180), one unit that cost ₹500, paid online by Razorpay. The store is
 * GST-registered, so the GST on fees is claimed back and left out.
 */
const base = (over: Partial<ProfitInput> = {}): ProfitInput => ({
  totalPaise: 118_000,
  taxPaise: 18_000,
  refundedPaise: 0,
  collectedPaise: null,
  lines: [
    {
      quantity: 1,
      restockedQuantity: 0,
      costAtSalePaise: 50_000,
      costEstimated: false,
      giftCard: false,
    },
  ],
  parcels: [parcel({ courierPaise: 6_500 })],
  payments: [paid('razorpay', 118_000)],
  rtoPaise: 0,
  costs: {
    methodFees: {},
    gatewayMethodFees: {},
    gatewayFees: { razorpay: { percentBps: 236, fixedPaise: 0 } },
    codFee: null,
    defaultDeliveryPaise: 10_000,
    messagePerShipmentPaise: 700,
  },
  feeGstClaimable: true,
  ...over,
})

describe('computeOrderProfit', () => {
  it('net sales without GST, less goods, courier and the gateway rate', () => {
    const p = computeOrderProfit(base())
    expect(p).toMatchObject({
      netSalesPaise: 100_000,
      goodsPaise: 50_000,
      courierPaise: 6_500,
      // 2.36% of ₹1,180 = ₹27.848 → 2,785 paise
      feesPaise: 2_785,
      rtoPaise: 0,
      profitPaise: 100_000 - 50_000 - 6_500 - 2_785,
    })
    expect(p.marginBps).toBe(4072)
    expect(p.feeSource).toBe('estimated')
    expect(p.flags).toEqual({
      costEstimated: false,
      costMissing: false,
      courierMissing: false,
      courierEstimated: false,
      courierDefaultAbroad: false,
      packingEstimated: false,
      packingMissing: false,
      feeFromRate: true,
      feeMissing: false,
      gstEstimated: false,
      conversionEstimated: false,
    })
  })

  it('a fee the gateway reported wins over the store rate', () => {
    const p = computeOrderProfit(
      base({ payments: [paid('razorpay', 118_000, { feePaise: 2_000 })] }),
    )
    expect(p.feesPaise).toBe(2_000)
    expect(p.flags.feeFromRate).toBe(false)
    expect(p.feeSource).toBe('actual')
  })

  it('a method with no rate and no reported fee is flagged, not guessed', () => {
    const p = computeOrderProfit(base({ costs: defaultProfitCosts }))
    expect(p.feesPaise).toBe(0)
    expect(p.flags.feeMissing).toBe(true)
    expect(p.feeSource).toBe('estimated')
  })

  it('store credit and direct transfers take no fee', () => {
    const p = computeOrderProfit(
      base({ payments: [paid('gift_card', 18_000), paid('manual', 100_000)] }),
    )
    expect(p.feesPaise).toBe(0)
    expect(p.flags.feeMissing).toBe(false)
    expect(p.feeSource).toBeNull()
  })

  it('cash on delivery pays the courier’s COD fee on the cash collected', () => {
    const p = computeOrderProfit(
      base({
        payments: [paid('cod', 118_000)],
        costs: {
          methodFees: {},
          gatewayMethodFees: {},
          gatewayFees: {},
          codFee: { percentBps: 200, fixedPaise: 3_000 },
          defaultDeliveryPaise: 10_000,
          messagePerShipmentPaise: 700,
        },
      }),
    )
    // 2% of ₹1,180 = 2,360 paise + ₹30
    expect(p.feesPaise).toBe(5_360)
  })

  it('a store that cannot claim GST back pays 18% on top of each rate', () => {
    const p = computeOrderProfit(
      base({
        payments: [paid('cod', 118_000)],
        costs: {
          methodFees: {},
          gatewayMethodFees: {},
          gatewayFees: {},
          codFee: { percentBps: 200, fixedPaise: 3_000 },
          defaultDeliveryPaise: 10_000,
          messagePerShipmentPaise: 700,
        },
        feeGstClaimable: false,
      }),
    )
    // 5,360 + 18% (964.8 → 965)
    expect(p.feesPaise).toBe(6_325)
  })

  it('a refund comes off net sales in proportion, GST share included', () => {
    const p = computeOrderProfit(base({ refundedPaise: 59_000 }))
    expect(p.netSalesPaise).toBe(50_000)
  })

  it('units returned to stock are not a cost; unknown costs are flagged', () => {
    const p = computeOrderProfit(
      base({
        lines: [
          {
            quantity: 3,
            restockedQuantity: 1,
            costAtSalePaise: 20_000,
            costEstimated: true,
            giftCard: false,
          },
          {
            quantity: 1,
            restockedQuantity: 0,
            costAtSalePaise: null,
            costEstimated: false,
            giftCard: false,
          },
          {
            quantity: 1,
            restockedQuantity: 0,
            costAtSalePaise: null,
            costEstimated: false,
            giftCard: true,
          },
        ],
      }),
    )
    expect(p.goodsPaise).toBe(40_000)
    expect(p.flags.costEstimated).toBe(true)
    expect(p.flags.costMissing).toBe(true)
  })

  it('packing and estimated delivery come off, and an estimate makes the profit a floor', () => {
    const p = computeOrderProfit(
      base({
        parcels: [
          parcel({ packingPaise: 800, courierPaise: 5_000 }),
          parcel({
            packingPaise: 2_500,
            packingEstimated: true,
            courierPaise: 10_000,
            courierEstimated: true,
          }),
        ],
      }),
    )
    expect(p.packingPaise).toBe(3_300)
    expect(p.courierPaise).toBe(15_000)
    expect(p.profitPaise).toBe(100_000 - 50_000 - 3_300 - 15_000 - 2_785)
    expect(p.flags).toMatchObject({
      courierEstimated: true,
      packingEstimated: true,
      packingMissing: false,
    })
    expect(p.estimated).toBe(true)
  })

  it('shipping insurance paid at booking comes off as its own line', () => {
    // #2532: Delhivery charged ₹44.37 and the insurance ₹37.23, both before GST.
    const p = computeOrderProfit(
      base({ parcels: [parcel({ courierPaise: 4_437, insurancePaise: 3_723 })] }),
    )
    expect(p).toMatchObject({ courierPaise: 4_437, insurancePaise: 3_723 })
    expect(p.profitPaise).toBe(100_000 - 50_000 - 4_437 - 3_723 - 2_785)
    // A parcel from before insurance was counted reads as none.
    expect(computeOrderProfit(base()).insurancePaise).toBe(0)
  })

  it('takes the message charge off once per live consignment', () => {
    // Two parcels: one booked once, one booked twice (a re-booking after a cancel is skipped
    // by parcelCost, so it reports 1 live of its 2).
    const p = computeOrderProfit(
      base({
        parcels: [
          parcel({ courierPaise: 6_500, liveShipments: 1 }),
          parcel({ courierPaise: 5_000, liveShipments: 1 }),
        ],
      }),
    )
    expect(p.messagesPaise).toBe(1_400)
    expect(p.profitPaise).toBe(100_000 - 50_000 - 11_500 - 1_400 - 2_785)
  })

  it('charges no messages with no consignment, and uses the store’s own figure', () => {
    // Not booked yet: delivery is estimated, but no message has gone out.
    expect(computeOrderProfit(base()).messagesPaise).toBe(0)
    expect(
      computeOrderProfit(base({ parcels: [parcel({ courierPaise: 0, liveShipments: 0 })] }))
        .messagesPaise,
    ).toBe(0)
    const custom = computeOrderProfit(
      base({
        parcels: [parcel({ courierPaise: 6_500, liveShipments: 2 })],
        costs: { ...base().costs, messagePerShipmentPaise: 1_250 },
      }),
    )
    expect(custom.messagesPaise).toBe(2_500)
    expect(custom.profitPaise).toBe(100_000 - 50_000 - 6_500 - 2_500 - 2_785)
  })

  it('reads ₹7 per consignment for a store that never saved it', () => {
    expect(defaultProfitCosts.messagePerShipmentPaise).toBe(700)
    const old = { settings: { core: { profit: { defaultDeliveryPaise: 9_000 } } } }
    expect(parseProfitCosts(old).messagePerShipmentPaise).toBe(700)
  })

  it('a box with no cost counts nothing and is flagged; real costs are not estimated', () => {
    const p = computeOrderProfit(
      base({ parcels: [parcel({ packingMissing: true, courierPaise: 6_500 })], payments: [] }),
    )
    expect(p.packingPaise).toBe(0)
    expect(p.flags.packingMissing).toBe(true)
    expect(p.estimated).toBe(false)
  })

  it('an RTO counts only what was collected and its return charge', () => {
    const p = computeOrderProfit(
      base({
        collectedPaise: 0,
        payments: [],
        lines: [
          {
            quantity: 1,
            restockedQuantity: 1,
            costAtSalePaise: 50_000,
            costEstimated: false,
            giftCard: false,
          },
        ],
        rtoPaise: 7_000,
      }),
    )
    expect(p).toMatchObject({ netSalesPaise: 0, goodsPaise: 0, profitPaise: -13_500 })
    expect(p.marginBps).toBeNull()
  })

  it('an order edited down after payment takes its refund off what was paid, once', () => {
    // #2510: paid ₹7,999, edited to ₹6,500, ₹1,499 refunded; GST inside the total ₹991.53.
    const edited = { totalPaise: 650_000, taxPaise: 99_153, refundedPaise: 149_900 }
    const p = computeOrderProfit(base({ ...edited, collectedPaise: 799_900 }))
    expect(p.netSalesPaise).toBe(550_847)
  })

  it('a refund on an unchanged paid order counts the same whether collected is known or not', () => {
    const order = { totalPaise: 650_000, taxPaise: 99_153, refundedPaise: 100_000 }
    // (650000 − 100000) × 550847 ÷ 650000, half up.
    const expected = Math.round((550_000 * 550_847) / 650_000)
    expect(computeOrderProfit(base({ ...order, collectedPaise: 650_000 })).netSalesPaise).toBe(
      expected,
    )
    // Unpaid or cash on delivery: nothing taken yet, the total less refunds.
    expect(computeOrderProfit(base({ ...order, collectedPaise: null })).netSalesPaise).toBe(
      expected,
    )
  })

  it('a cancelled order that took nothing has no net sales, even with a refund on record', () => {
    const p = computeOrderProfit(base({ collectedPaise: 0, refundedPaise: 10_000, payments: [] }))
    expect(p.netSalesPaise).toBe(0)
  })
})

describe('feeOn', () => {
  it('rounds half up and adds the fixed part; nothing on nothing', () => {
    expect(feeOn(1_000, { percentBps: 250, fixedPaise: 0 })).toBe(25)
    expect(feeOn(10, { percentBps: 250, fixedPaise: 100 })).toBe(100)
    expect(feeOn(0, { percentBps: 250, fixedPaise: 100 })).toBe(0)
  })
})

describe('allocateProfit', () => {
  it('shares net sales and overheads by line value, adding back exactly', () => {
    const shares = allocateProfit(
      {
        netSalesPaise: 100_001,
        packingPaise: 800,
        courierPaise: 6_500,
        insurancePaise: 1_000,
        feesPaise: 2_785,
        rtoPaise: 0,
      },
      [
        { grossPaise: 2, goodsPaise: 30_000 },
        { grossPaise: 1, goodsPaise: 20_000 },
      ],
    )
    expect(shares.reduce((n, s) => n + s.netSalesPaise, 0)).toBe(100_001)
    expect(shares.map((s) => s.netSalesPaise)).toEqual([66_667, 33_334])
    const overhead = 800 + 6_500 + 1_000 + 2_785
    expect(shares.reduce((n, s) => n + s.profitPaise, 0)).toBe(100_001 - 50_000 - overhead)
  })
})

describe('profit cost settings', () => {
  it('round-trips through store.apps and keeps every other entry', () => {
    const apps = {
      installed: ['gst-invoices'],
      settings: { core: { tax: { composition: true } }, emi: { on: true } },
    }
    const costs = {
      methodFees: { upi: { percentBps: 0, fixedPaise: 0 } },
      gatewayMethodFees: { snapmint: { all: { percentBps: 400, fixedPaise: 0 } } },
      gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
      codFee: null,
      defaultDeliveryPaise: 9_000,
      messagePerShipmentPaise: 900,
    }
    const next = withProfitCosts(apps, costs)
    expect(parseProfitCosts(next)).toEqual(costs)
    expect(next.installed).toEqual(['gst-invoices'])
    expect(next.settings?.emi).toEqual({ on: true })
    expect((next.settings?.core as { tax?: unknown } | undefined)?.tax).toEqual({
      composition: true,
    })
  })

  it('reads nothing set from a blank or broken blob', () => {
    expect(parseProfitCosts(null)).toEqual(defaultProfitCosts)
    expect(parseProfitCosts({ settings: { core: { profit: { codFee: 'x' } } } })).toEqual(
      defaultProfitCosts,
    )
  })

  it('starts from Razorpay’s standard rates until the store saves its own', () => {
    expect(defaultProfitCosts.methodFees).toEqual(STANDARD_METHOD_FEES)
    // A store that saved before rates by method existed gets them too.
    const old = { settings: { core: { profit: { gatewayFees: {}, codFee: null } } } }
    expect(parseProfitCosts(old).methodFees).toEqual(STANDARD_METHOD_FEES)
    // Rates the merchant cleared stay cleared.
    const cleared = { settings: { core: { profit: { methodFees: {} } } } }
    expect(parseProfitCosts(cleared).methodFees).toEqual({})
  })
})

const card = (over: Partial<PaymentMethodDetail> = {}): PaymentMethodDetail => ({
  kind: 'card',
  ...over,
})

describe('methodRateIdOf', () => {
  it('prices each way of paying, most specific first', () => {
    expect(methodRateIdOf({ kind: 'upi' })).toBe('upi')
    expect(methodRateIdOf(card({ cardType: 'debit', network: 'rupay' }))).toBe('rupay_debit')
    expect(methodRateIdOf(card({ cardType: 'debit', network: 'visa' }))).toBe('debit_card')
    expect(methodRateIdOf(card({ cardType: 'prepaid', network: 'rupay' }))).toBe('debit_card')
    expect(methodRateIdOf(card({ cardType: 'credit', network: 'rupay' }))).toBe('credit_card')
    expect(methodRateIdOf(card({ cardType: 'credit', network: 'amex' }))).toBe('corporate_card')
    expect(methodRateIdOf(card({ cardType: 'credit', network: 'diners' }))).toBe('corporate_card')
    expect(methodRateIdOf(card({ cardType: 'credit', corporate: true }))).toBe('corporate_card')
    expect(methodRateIdOf(card({ cardType: 'debit', network: 'rupay', international: true }))).toBe(
      'international_card',
    )
    expect(methodRateIdOf({ kind: 'netbanking', provider: 'HDFC' })).toBe('netbanking')
    expect(methodRateIdOf({ kind: 'wallet' })).toBe('wallet')
    expect(methodRateIdOf({ kind: 'emi', cardType: 'credit' })).toBe('emi')
    expect(methodRateIdOf({ kind: 'cardless_emi' })).toBe('emi')
    expect(methodRateIdOf({ kind: 'paylater' })).toBe('pay_later')
  })

  it('does not guess when the gateway did not say enough', () => {
    expect(methodRateIdOf(null)).toBeNull()
    expect(methodRateIdOf(card())).toBeNull()
    expect(methodRateIdOf({ kind: 'other' })).toBeNull()
  })
})

describe('paymentFee', () => {
  const costs = {
    methodFees: {
      upi: { percentBps: 0, fixedPaise: 0 },
      credit_card: { percentBps: 200, fixedPaise: 0 },
      corporate_card: { percentBps: 300, fixedPaise: 0 },
    },
    gatewayMethodFees: {},
    gatewayFees: {
      razorpay: { percentBps: 250, fixedPaise: 0 },
      decentro: { percentBps: 50, fixedPaise: 0 },
    },
    codFee: null,
    defaultDeliveryPaise: 10_000,
    messagePerShipmentPaise: 700,
  }

  it('uses the gateway’s fee first, without the GST inside it when it can be claimed', () => {
    const p = paid('razorpay', 100_000, {
      feePaise: 2_360,
      feeTaxPaise: 360,
      method: card({ cardType: 'credit' }),
    })
    expect(paymentFee(p, costs, true)).toEqual({ paise: 2_000, source: 'actual' })
    expect(paymentFee(p, costs, false)).toEqual({ paise: 2_360, source: 'actual' })
  })

  it('an actual fee with no GST split counts in full', () => {
    const p = paid('razorpay', 100_000, { feePaise: 1_000 })
    expect(paymentFee(p, costs, true)).toEqual({ paise: 1_000, source: 'actual' })
  })

  it('then the rate for how the shopper paid, adding 18% GST unless claimed back', () => {
    const p = paid('razorpay', 100_000, { method: card({ cardType: 'credit', network: 'visa' }) })
    // 2% of ₹1,000 = ₹20, + 18% GST = ₹23.60
    expect(paymentFee(p, costs, true)).toEqual({ paise: 2_000, source: 'rate' })
    expect(paymentFee(p, costs, false)).toEqual({ paise: 2_360, source: 'rate' })
    const amex = paid('cashfree', 100_000, {
      method: card({ cardType: 'credit', network: 'amex' }),
    })
    expect(paymentFee(amex, costs, true).paise).toBe(3_000)
    const upi = paid('razorpay_upi', 100_000, { method: { kind: 'upi' } })
    expect(paymentFee(upi, costs, false)).toEqual({ paise: 0, source: 'rate' })
  })

  it('then the gateway’s rate: method unknown, method not priced, or another gateway', () => {
    expect(paymentFee(paid('razorpay', 100_000), costs, true).paise).toBe(2_500)
    const wallet = paid('razorpay', 100_000, { method: { kind: 'wallet' } })
    expect(paymentFee(wallet, costs, true).paise).toBe(2_500)
    // Decentro is priced by its own rate even though it records UPI.
    const decentro = paid('decentro', 100_000, { method: { kind: 'upi' } })
    expect(paymentFee(decentro, costs, true).paise).toBe(500)
  })

  it('flags a payment nothing prices, and skips fee-free ones', () => {
    expect(paymentFee(paid('cashfree', 100_000), costs, true)).toEqual({
      paise: 0,
      source: 'missing',
    })
    expect(paymentFee(paid('gift_card', 100_000), costs, true).source).toBe('none')
    expect(paymentFee(paid('razorpay', 0), costs, true).source).toBe('none')
  })

  it('the order shows mixed when some fees are actual and some estimated', () => {
    const p = computeOrderProfit(
      base({
        costs,
        payments: [
          paid('razorpay', 50_000, { feePaise: 1_180, feeTaxPaise: 180 }),
          paid('razorpay', 68_000, { method: card({ cardType: 'credit' }) }),
        ],
      }),
    )
    expect(p.feesPaise).toBe(1_000 + 1_360)
    expect(p.feeSource).toBe('mixed')
  })
})

describe('paymentFee with a fee card per gateway', () => {
  const rate = (percentBps: number) => ({ percentBps, fixedPaise: 0 })
  /** Live's shared table (Razorpay's real rates), plus per-gateway cards. */
  const costs = {
    methodFees: { upi: rate(165), credit_card: rate(195), debit_card: rate(150) },
    gatewayMethodFees: {
      razorpay: { upi: rate(100), credit_card: rate(180) },
      phonepe: { upi: rate(50), wallet: rate(120) },
      snapmint: { all: rate(400) },
    },
    gatewayFees: { cashfree: rate(250), razorpay: rate(260), phonepe: rate(90) },
    codFee: null,
    defaultDeliveryPaise: 10_000,
    messagePerShipmentPaise: 700,
  }
  const credit = card({ cardType: 'credit', network: 'visa' })

  it('uses the gateway’s own rate for how the shopper paid', () => {
    expect(paymentFee(paid('razorpay', 100_000, { method: credit }), costs, true)).toEqual({
      paise: 1_800,
      source: 'rate',
    })
    // Razorpay UPI QR shares Razorpay's card.
    const qr = paid('razorpay_upi', 100_000, { method: { kind: 'upi' } })
    expect(paymentFee(qr, costs, true).paise).toBe(1_000)
    const phonepe = paid('phonepe', 100_000, { method: { kind: 'wallet' } })
    expect(paymentFee(phonepe, costs, true).paise).toBe(1_200)
  })

  it('Snapmint’s one rate covers every payment, method known or not', () => {
    expect(paymentFee(paid('snapmint', 100_000), costs, true).paise).toBe(4_000)
    const emi = paid('snapmint', 100_000, { method: { kind: 'cardless_emi' } })
    expect(paymentFee(emi, costs, false).paise).toBe(4_720)
  })

  it('falls back to the shared table for Razorpay or Cashfree with no card of their own', () => {
    const cf = paid('cashfree', 100_000, { method: credit })
    expect(paymentFee(cf, costs, true).paise).toBe(1_950)
    const debit = paid('cashfree', 100_000, { method: card({ cardType: 'debit' }) })
    expect(paymentFee(debit, costs, true).paise).toBe(1_500)
  })

  it('then the gateway’s flat rate', () => {
    // Razorpay has its own card but no debit row: its flat rate, not the shared table.
    const debit = paid('razorpay', 100_000, { method: card({ cardType: 'debit' }) })
    expect(paymentFee(debit, costs, true).paise).toBe(2_600)
    // Method not known.
    expect(paymentFee(paid('cashfree', 100_000), costs, true).paise).toBe(2_500)
    // PhonePe's card has no credit row.
    const pp = paid('phonepe', 100_000, { method: credit })
    expect(paymentFee(pp, costs, true).paise).toBe(900)
  })

  it('the fee the gateway reported always wins', () => {
    const p = paid('snapmint', 100_000, { feePaise: 3_000, feeTaxPaise: 0 })
    expect(paymentFee(p, costs, true)).toEqual({ paise: 3_000, source: 'actual' })
    const r = paid('razorpay', 100_000, { method: credit, feePaise: 700, feeTaxPaise: 0 })
    expect(paymentFee(r, costs, true)).toEqual({ paise: 700, source: 'actual' })
  })

  it('old saved settings read with no cards, so the shared table keeps working', () => {
    const old = { settings: { core: { profit: { methodFees: { upi: rate(165) } } } } }
    const parsed = parseProfitCosts(old)
    expect(parsed.gatewayMethodFees).toEqual({})
    const upi = paid('razorpay', 100_000, { method: { kind: 'upi' } })
    expect(paymentFee(upi, parsed, true).paise).toBe(1_650)
  })
})

describe('cancelled orders and goods (unitsBackInStock)', () => {
  const line = (restockedQuantity: number) => ({
    quantity: 13,
    restockedQuantity,
    costAtSalePaise: 1_872_200,
    costEstimated: false,
    giftCard: false,
  })

  it('a cancelled order that never shipped has every unit back in stock', () => {
    expect(
      unitsBackInStock({ quantity: 13, returnedToStock: 0, cancelled: true, shipped: false }),
    ).toBe(13)
    // Fees and the courier still count: only the goods drop out.
    const profit = computeOrderProfit(
      base({ collectedPaise: 118_000, refundedPaise: 118_000, lines: [line(13)] }),
    )
    expect(profit.goodsPaise).toBe(0)
    expect(profit.feesPaise).toBe(2_785)
    expect(profit.courierPaise).toBe(6_500)
    expect(profit.profitPaise).toBe(-2_785 - 6_500)
  })

  it('a cancelled order that shipped keeps what returns decided', () => {
    expect(
      unitsBackInStock({ quantity: 13, returnedToStock: 4, cancelled: true, shipped: true }),
    ).toBe(4)
    expect(computeOrderProfit(base({ lines: [line(4)] })).goodsPaise).toBe(9 * 1_872_200)
  })

  it('an order that was not cancelled is unchanged', () => {
    expect(
      unitsBackInStock({ quantity: 13, returnedToStock: 0, cancelled: false, shipped: false }),
    ).toBe(0)
    expect(
      unitsBackInStock({ quantity: 2, returnedToStock: 1, cancelled: false, shipped: true }),
    ).toBe(1)
  })
})

describe('shipped, then refunded or cancelled (#2367)', () => {
  it('a cancelled order that shipped counts the units that went out and were not restocked', () => {
    // 2 of 3 packed and sent, then cancelled: the unpacked one was released back to stock.
    expect(
      unitsBackInStock({
        quantity: 3,
        returnedToStock: 0,
        cancelled: true,
        shipped: true,
        shippedUnits: 2,
      }),
    ).toBe(1)
    // One of the two that went out came back and was put back on sale.
    expect(
      unitsBackInStock({
        quantity: 3,
        returnedToStock: 1,
        cancelled: true,
        shipped: true,
        shippedUnits: 2,
      }),
    ).toBe(2)
    // Every unit that went out came back into stock: no goods cost.
    expect(
      unitsBackInStock({
        quantity: 1,
        returnedToStock: 1,
        cancelled: true,
        shipped: true,
        shippedUnits: 1,
      }),
    ).toBe(1)
  })

  it('refunds count our rows plus Shopify’s, and a fully refunded order everything taken', () => {
    expect(
      refundedOnRecord({
        refundRowsPaise: 10_000,
        importedRefundPaise: 5_000,
        fullyRefunded: false,
        takenPaise: 118_000,
      }),
    ).toBe(15_000)
    // Marked refunded by hand (store credit outside the app): nothing on record, all of it back.
    expect(
      refundedOnRecord({
        refundRowsPaise: 0,
        importedRefundPaise: null,
        fullyRefunded: true,
        takenPaise: 1_389_900,
      }),
    ).toBe(1_389_900)
    expect(
      refundedOnRecord({
        refundRowsPaise: 0,
        importedRefundPaise: null,
        fullyRefunded: false,
        takenPaise: 118_000,
      }),
    ).toBe(0)
  })

  it('a full refund after shipping, unit not restocked: a loss of goods, courier and fee', () => {
    const profit = computeOrderProfit(base({ collectedPaise: 118_000, refundedPaise: 118_000 }))
    expect(profit.netSalesPaise).toBe(0)
    expect(profit.goodsPaise).toBe(50_000)
    expect(profit.courierPaise).toBe(6_500)
    expect(profit.feesPaise).toBe(2_785)
    expect(profit.profitPaise).toBe(-50_000 - 6_500 - 2_785)
    expect(profit.marginBps).toBeNull()
  })

  it('a partial refund after shipping keeps the rest of the sale', () => {
    const profit = computeOrderProfit(base({ collectedPaise: 118_000, refundedPaise: 59_000 }))
    expect(profit.netSalesPaise).toBe(50_000)
    expect(profit.goodsPaise).toBe(50_000)
  })
})

describe('GST inside an order that saved none', () => {
  const line = (over: Partial<Parameters<typeof estimatedGst>[1][number]> = {}) => ({
    quantity: 1,
    unitPricePaise: 118_000,
    giftCard: false,
    lineGstRate: null,
    taxable: true,
    productGstRate: null,
    ...over,
  })

  it('takes the GST out of a tax-inclusive total at each line’s rate', () => {
    // #2445: ₹26,361 all at 18% → ₹4,021.17 GST inside.
    expect(gstInsideTotal(2_636_100, [{ grossPaise: 2_636_100, ratePercent: 18 }])).toBe(402_117)
    // ₹1,180 at 18% and ₹1,050 at 5%: ₹180 + ₹50.
    expect(
      gstInsideTotal(223_000, [
        { grossPaise: 118_000, ratePercent: 18 },
        { grossPaise: 105_000, ratePercent: 5 },
      ]),
    ).toBe(23_000)
    expect(gstInsideTotal(0, [{ grossPaise: 100, ratePercent: 18 }])).toBe(0)
  })

  it('shipping and discounts carry the lines’ blended share', () => {
    // Lines ₹1,180 at 18%, total ₹1,239 with ₹59 shipping: 18/118 of it all.
    expect(gstInsideTotal(123_900, [{ grossPaise: 118_000, ratePercent: 18 }])).toBe(18_900)
  })

  it('uses the line’s saved rate, else the product’s, else the store default', () => {
    const store = { ratePercent: 12, composition: false }
    expect(estimatedGst(118_000, [line({ lineGstRate: 18 })], store)).toBe(18_000)
    // Placed with Charge GST off (rate 0 saved): the product's rate now.
    expect(estimatedGst(105_000, [line({ lineGstRate: 0, productGstRate: 5 })], store)).toBe(5_000)
    expect(estimatedGst(112_000, [line()], store)).toBe(12_000)
    // The product is gone (Shopify import with no variant): the store default.
    expect(estimatedGst(112_000, [line({ taxable: null })], store)).toBe(12_000)
  })

  it('gift cards, goods without Charge GST and composition stores carry none', () => {
    expect(estimatedGst(118_000, [line({ giftCard: true })], NO_STORE_GST)).toBe(0)
    expect(estimatedGst(118_000, [line({ taxable: false })], NO_STORE_GST)).toBe(0)
    expect(estimatedGst(118_000, [line()], { ratePercent: 18, composition: true })).toBe(0)
  })

  it('no priced lines: the whole total at the store rate (18% without one)', () => {
    expect(estimatedGst(118_000, [], NO_STORE_GST)).toBe(18_000)
  })

  it('#2445: net sales leave the worked-out GST out and the card is told', () => {
    const p = computeOrderProfit(
      base({
        totalPaise: 2_636_100,
        taxPaise: 402_117,
        gstEstimated: true,
        lines: [
          {
            quantity: 1,
            restockedQuantity: 0,
            costAtSalePaise: 1_858_719,
            costEstimated: false,
            giftCard: false,
          },
        ],
        parcels: [parcel({ courierPaise: 34_739 })],
        payments: [],
      }),
    )
    expect(p.netSalesPaise).toBe(2_233_983)
    expect(p.profitPaise).toBe(2_233_983 - 1_858_719 - 34_739)
    expect(p.flags.gstEstimated).toBe(true)
  })
})

describe('payments in another currency (order #2575, £122.99 by Razorpay)', () => {
  // Booked at India list prices: ₹14,780. Razorpay converted £122.99 at its own rate to
  // ₹14,446 and took 4% of that, ₹577.83, plus ₹104 GST.
  const uk = (over: Partial<ProfitPayment> = {}) =>
    paid('razorpay', 1_478_000, {
      currency: 'GBP',
      method: card({ cardType: 'debit', international: true }),
      ...over,
    })
  const known = uk({ settledBasePaise: 1_444_600, feePaise: 68_183, feeTaxPaise: 10_400 })
  const intlCard = {
    ...base().costs,
    gatewayMethodFees: { razorpay: { international_card: { percentBps: 400, fixedPaise: 0 } } },
  }
  const order = (p: ProfitPayment) =>
    base({
      totalPaise: 1_478_000,
      taxPaise: 0,
      payments: [p],
      costs: intlCard,
      feeGstClaimable: true,
    })

  it('counts the exchange difference and the real fee once the gateway reports', () => {
    const r = computeOrderProfit(order(known))
    expect(r.conversionPaise).toBe(33_400)
    // GST on the fee is claimed back: the fee before GST.
    expect(r.feesPaise).toBe(57_783)
    expect(r.flags.conversionEstimated).toBe(false)
    expect(r.feeSource).toBe('actual')
    const before = computeOrderProfit(order(uk({ feePaise: 68_183, feeTaxPaise: 10_400 })))
    // Before this change the ₹334 never showed: profit was overstated by exactly that.
    expect(before.profitPaise - r.profitPaise).toBe(33_400)
  })

  it('what landed: ₹14,446 − fee ₹577.83 − GST ₹104 = ₹13,764.17', () => {
    expect(paymentReceived(known, intlCard)).toEqual({
      basePaise: 1_444_600,
      feeBeforeGstPaise: 57_783,
      feeGstPaise: 10_400,
      receivedPaise: 1_376_417,
      baseEstimated: false,
      feeSource: 'actual',
      estimated: false,
    })
  })

  it('estimates from the book figure and the fee card’s international rate until then', () => {
    const r = computeOrderProfit(order(uk()))
    expect(r.conversionPaise).toBe(0)
    expect(r.flags.conversionEstimated).toBe(true)
    expect(r.estimated).toBe(true)
    // 4% of ₹14,780, GST claimed back.
    expect(r.feesPaise).toBe(59_120)
    const got = paymentReceived(uk(), intlCard)
    expect(got).toMatchObject({
      basePaise: 1_478_000,
      feeBeforeGstPaise: 59_120,
      feeGstPaise: 10_642,
      receivedPaise: 1_478_000 - 59_120 - 10_642,
      baseEstimated: true,
      feeSource: 'rate',
      estimated: true,
    })
  })

  it('a known base with no fee yet: the rate is worked on the gateway’s base', () => {
    const r = computeOrderProfit(order(uk({ settledBasePaise: 1_444_600 })))
    expect(r.feesPaise).toBe(57_784)
    expect(r.conversionPaise).toBe(33_400)
  })

  it('prices a foreign payment at the international row even when the card reads domestic', () => {
    const costs = {
      ...intlCard,
      gatewayMethodFees: {
        cashfree: {
          debit_card: { percentBps: 190, fixedPaise: 0 },
          international_card: { percentBps: 350, fixedPaise: 0 },
        },
      },
    }
    const p = paid('cashfree', 100_000, { currency: 'USD', method: card({ cardType: 'debit' }) })
    expect(paymentFee(p, costs, true)).toEqual({ paise: 3_500, source: 'rate' })
    // No international row on the card: the method's own row.
    const noIntl = {
      ...costs,
      gatewayMethodFees: { cashfree: { debit_card: costs.gatewayMethodFees.cashfree.debit_card } },
    }
    expect(paymentFee(p, noIntl, true)).toEqual({ paise: 1_900, source: 'rate' })
  })

  it('a better rate than our prices is a gain; rupee payments never convert', () => {
    expect(conversionDifference(uk({ settledBasePaise: 1_500_000 }))).toBe(-22_000)
    expect(conversionDifference(paid('razorpay', 100_000, { settledBasePaise: 90_000 }))).toBe(0)
    expect(settledBaseOf(paid('razorpay', 100_000))).toEqual({ paise: 100_000, estimated: false })
  })

  it('the conversion is shared over the lines like the other costs', () => {
    const shares = allocateProfit(
      { netSalesPaise: 1_000, courierPaise: 0, feesPaise: 0, rtoPaise: 0, conversionPaise: 100 },
      [
        { grossPaise: 1, goodsPaise: 0 },
        { grossPaise: 1, goodsPaise: 0 },
      ],
    )
    expect(shares.map((s) => s.profitPaise)).toEqual([450, 450])
  })
})
