import {
  CheckoutRuleViolation,
  DiscountCodeRefused,
  DuplicateCheckout,
  OutOfStock,
  TotalWentUp,
} from '@commerce/core'
import { describe, expect, it } from 'vitest'
import {
  compareDecision,
  decisionRows,
  type Money,
  moneyOfRow,
  type RsDecision,
  type TsDecision,
  tsRefusalOf,
} from './place-order-compare'

const money: Money = {
  subtotalPaise: 100_000,
  discountPaise: 10_000,
  shippingPaise: 5_000,
  adjustmentPaise: -1_800,
  taxPaise: 14_217,
  cgstPaise: 7_109,
  sgstPaise: 7_108,
  igstPaise: 0,
  totalPaise: 93_200,
}

const rsOrder = (over: Partial<Money> = {}): RsDecision => ({
  outcome: 'order',
  money: { ...money, ...over },
  paymentMethod: 'razorpay',
  draft: null,
  gateway: { provider: 'razorpay', amountPaise: 93_200, offline: false },
})
const tsOrder: TsDecision = {
  outcome: 'order',
  money,
  paymentMethod: 'razorpay',
  reuse: false,
  gateway: { provider: 'razorpay', amountPaise: 93_200 },
}

describe('tsRefusalOf', () => {
  it('names each refusal the way Rust does', () => {
    expect(
      tsRefusalOf(new CheckoutRuleViolation('cod_over_limit', { amountPaise: 500_000 })),
    ).toEqual({
      code: 'CHECKOUT_RULE',
      sub: 'cod_over_limit',
      amountPaise: 500_000,
    })
    expect(
      tsRefusalOf(
        new CheckoutRuleViolation('contact', { fields: { phone: 'Enter a phone', email: 'x' } }),
      ),
    ).toEqual({ code: 'CHECKOUT_RULE', sub: 'contact:email,phone', amountPaise: null })
    expect(tsRefusalOf(new DiscountCodeRefused('SAVE10', 'once_per_customer'))).toEqual({
      code: 'DISCOUNT_CODE_REFUSED',
      sub: 'once_per_customer',
      amountPaise: null,
    })
    expect(
      tsRefusalOf(new TotalWentUp({ totalPaise: 1_000, payNowPaise: 1_200 }, 'payNow')),
    ).toEqual({ code: 'TOTAL_WENT_UP', sub: 'payNow', amountPaise: 1_200 })
    const dup = new DuplicateCheckout(
      'unpaid',
      { id: 'o1', number: 1001, draftNumber: null, placedAt: new Date() } as never,
      { sameContact: true, now: new Date() },
    )
    expect(tsRefusalOf(dup)).toEqual({
      code: 'DUPLICATE_CHECKOUT',
      sub: 'unpaid',
      amountPaise: null,
    })
    expect(tsRefusalOf(new OutOfStock('v1'))).toEqual({
      code: 'OUT_OF_STOCK',
      sub: null,
      amountPaise: null,
    })
    expect(tsRefusalOf(new Error('db down'))).toBeNull()
  })
})

describe('compareDecision', () => {
  it('is empty when the money, the way to pay and the gateway start agree', () => {
    expect(compareDecision(tsOrder, rsOrder())).toEqual([])
    // 12.0 from Rust's GST maths reads as 12.
    expect(compareDecision(tsOrder, rsOrder({ cgstPaise: 7109.0 }))).toEqual([])
  })

  it('names each money field that differs, in paise', () => {
    expect(
      compareDecision(tsOrder, rsOrder({ igstPaise: 14_217, cgstPaise: 0, sgstPaise: 0 })),
    ).toEqual([
      { field: 'money.cgstPaise', ts: '7109', rs: '0' },
      { field: 'money.sgstPaise', ts: '7108', rs: '0' },
      { field: 'money.igstPaise', ts: '0', rs: '14217' },
    ])
  })

  it('compares refusals by code, reason and amount', () => {
    const ts: TsDecision = {
      outcome: 'refused',
      refusal: { code: 'CHECKOUT_RULE', sub: 'cod_over_limit', amountPaise: 500_000 },
    }
    const same: RsDecision = { outcome: 'refused', refusal: { ...ts.refusal } }
    expect(compareDecision(ts, same)).toEqual([])
    const other: RsDecision = {
      outcome: 'refused',
      refusal: { code: 'CHECKOUT_RULE', sub: 'cod_blocked_pincode', amountPaise: null },
    }
    expect(compareDecision(ts, other)).toEqual([
      {
        field: 'refusal',
        ts: 'CHECKOUT_RULE|cod_over_limit|500000',
        rs: 'CHECKOUT_RULE|cod_blocked_pincode|-',
      },
    ])
    expect(compareDecision(ts, rsOrder())).toEqual([
      { field: 'outcome', ts: 'refused CHECKOUT_RULE', rs: 'order' },
    ])
  })

  it('calls a replay Rust saw as a new order a race, and checks a replay is the same order', () => {
    expect(compareDecision({ outcome: 'replay', orderId: 'o1' }, rsOrder())).toBe('raced')
    const replay: RsDecision = {
      outcome: 'replay',
      orderId: 'o1',
      draft: false,
      startsGateway: true,
    }
    expect(compareDecision({ outcome: 'replay', orderId: 'o1' }, replay)).toEqual([])
    expect(compareDecision({ outcome: 'replay', orderId: 'o2' }, replay)).toEqual([
      { field: 'replay.order', ts: 'same', rs: 'another' },
    ])
  })

  it('checks a draft written again', () => {
    const ts: TsDecision = { ...tsOrder, outcome: 'draft', reuse: true }
    const rs: RsDecision = {
      outcome: 'draft',
      money,
      paymentMethod: 'razorpay',
      draft: { holdMinutes: 30, reuse: false },
      gateway: { provider: 'razorpay', amountPaise: 93_200, offline: false },
    }
    expect(compareDecision(ts, rs)).toEqual([{ field: 'draft.reuse', ts: 'true', rs: 'false' }])
  })
})

describe('decisionRows', () => {
  it('writes a tally and one row per difference, with no contact in any row', () => {
    expect(decisionRows({ decision: rsOrder(), fallback: null }, tsOrder)).toEqual([
      ['place-order', 'same:order'],
    ])
    expect(decisionRows({ decision: null, fallback: 'gift cards spent' }, tsOrder)).toEqual([
      ['place-order', 'gift cards spent'],
    ])
    expect(decisionRows({ decision: rsOrder(), fallback: null }, { outcome: 'error' })).toEqual([
      ['place-order', 'ts-error'],
    ])
    expect(
      decisionRows({ decision: rsOrder({ totalPaise: 94_000 }), fallback: null }, tsOrder),
    ).toEqual([
      ['place-order', 'differs:order'],
      ['place-order:money.totalPaise', 'ts=93200 rs=94000'],
    ])
    expect(
      decisionRows({ decision: rsOrder(), fallback: null }, { outcome: 'replay', orderId: 'o' }),
    ).toEqual([['place-order', 'raced']])
  })
})

describe('moneyOfRow', () => {
  it('reads the GST split from tax_breakdown, 0 when missing', () => {
    expect(
      moneyOfRow({
        subtotalPaise: 1,
        discountPaise: 2,
        shippingPaise: 3,
        paymentAdjustmentPaise: 4,
        taxPaise: 5,
        taxBreakdown: { igstPaise: 5 },
        totalPaise: 6,
      }),
    ).toEqual({
      subtotalPaise: 1,
      discountPaise: 2,
      shippingPaise: 3,
      adjustmentPaise: 4,
      taxPaise: 5,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 5,
      totalPaise: 6,
    })
  })
})
