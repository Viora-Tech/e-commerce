import { describe, expect, it } from 'vitest'
import {
  canRefund,
  EXTRAS,
  markOutcome,
  paidParts,
  parseMark,
  type RefundMark,
  type RefundOrder,
  refundAmount,
  refundablePayments,
  refundWays,
  SETTLE_MS,
  tickedPaise,
} from '@/lib/refund-plan'

const pay = (over: Partial<RefundOrder['payments'][number]> = {}) => ({
  id: 'p1',
  provider: 'razorpay',
  providerPaymentId: 'pay_1',
  status: 'captured',
  amountPaise: 449_900,
  methodDetail: { kind: 'upi' },
  createdAt: '2026-12-11T06:00:00.000Z',
  ...over,
})
const back = (id: string, amountPaise: number, status = 'processed', paymentId = 'p1') => ({
  id,
  paymentId,
  amountPaise,
  status,
})
const order: RefundOrder = {
  status: 'open',
  importedFrom: null,
  totalPaise: 449_900,
  shippingPaise: 0,
  paymentAdjustmentPaise: 0,
  customerId: 'c1',
  email: 'a@b.in',
  phone: null,
  payments: [pay()],
  refunds: [],
  lines: [
    { id: 'l1', quantity: 1, unitPricePaise: 329_900 },
    { id: 'l2', quantity: 1, unitPricePaise: 120_000 },
  ],
}
const all = (o: RefundOrder) => new Set([...o.lines.map((l) => l.id), EXTRAS])
const only = (o: RefundOrder) => refundablePayments(o)[0] ?? null

describe('what is left to refund', () => {
  it('takes off what went back, but not a refund that failed', () => {
    const o = { ...order, refunds: [back('r1', 100_000), back('r2', 50_000, 'failed')] }
    expect(only(o)?.leftPaise).toBe(349_900)
    expect(only({ ...order, refunds: [back('r1', 1, 'pending')] })?.leftPaise).toBe(449_899)
  })

  it('has nothing for money that never came in or all went back', () => {
    for (const status of ['created', 'pending', 'authorized', 'failed', 'cancelled'])
      expect(canRefund({ ...order, payments: [pay({ status })] })).toBe(false)
    expect(canRefund({ ...order, refunds: [back('r1', 449_900)] })).toBe(false)
    expect(canRefund({ ...order, status: 'cancelled' })).toBe(true)
  })

  it('keeps several payments apart, gateway money first', () => {
    const o = {
      ...order,
      payments: [
        pay({ id: 'credit', provider: 'store_credit', amountPaise: 400_000 }),
        pay({ amountPaise: 49_900 }),
      ],
      refunds: [back('r1', 10_000, 'processed', 'credit')],
    }
    expect(refundablePayments(o).map((p) => [p.id, p.leftPaise])).toEqual([
      ['p1', 49_900],
      ['credit', 390_000],
    ])
  })
})

describe('where it can go', () => {
  const ways = (over: Partial<RefundOrder['payments'][number]>, o = order, original = true) => {
    const p = only({ ...o, payments: [pay(over)] })
    return p ? refundWays(p, o, original) : []
  }

  it('offers the gateway only when the server does and it knows the payment', () => {
    expect(ways({})).toEqual(['original', 'store_credit', 'manual'])
    expect(ways({}, order, false)).toEqual(['store_credit', 'manual'])
    expect(ways({ providerPaymentId: null })).toEqual(['store_credit', 'manual'])
    expect(ways({}, { ...order, importedFrom: 'shopify' })).toEqual(['store_credit', 'manual'])
  })

  it('never offers a gateway for cash', () => {
    expect(ways({ provider: 'cod' })).toEqual(['store_credit', 'manual'])
    expect(ways({ provider: 'manual' })).toEqual(['store_credit', 'manual'])
  })

  it('sends gift card and store credit money back only where it came from', () => {
    expect(ways({ provider: 'gift_card' })).toEqual(['back'])
    expect(ways({ provider: 'store_credit' })).toEqual(['back'])
  })

  it('has no store credit without anyone to hold it', () => {
    const nobody = { ...order, customerId: null, email: null, phone: null }
    expect(ways({}, nobody)).toEqual(['original', 'manual'])
  })
})

describe('what the ticked items are worth', () => {
  it('is the line price when nothing was taken off', () => {
    expect(tickedPaise(order, new Set(['l1']))).toBe(329_900)
    expect(tickedPaise(order, new Set())).toBe(0)
    expect(tickedPaise(order, all(order))).toBe(449_900)
  })

  it('takes the discount off each item by its share', () => {
    // 10% off 4,499 = 449.90
    const o = { ...order, totalPaise: 404_910 }
    expect(tickedPaise(o, new Set(['l1']))).toBe(296_910)
    expect(tickedPaise(o, new Set(['l2']))).toBe(108_000)
  })

  it('leaves shipping and the cash fee out until they are ticked', () => {
    const o = {
      ...order,
      totalPaise: 449_900 + 9_900 + 5_000,
      shippingPaise: 9_900,
      paymentAdjustmentPaise: 5_000,
    }
    expect(paidParts(o)).toEqual({ goodsPaise: 449_900, extrasPaise: 14_900 })
    expect(tickedPaise(o, new Set(['l1', 'l2']))).toBe(449_900)
    expect(tickedPaise(o, all(o))).toBe(o.totalPaise)
  })

  it('counts a saving for paying by UPI as a cheaper item', () => {
    const o = { ...order, totalPaise: 427_405, paymentAdjustmentPaise: -22_495 }
    expect(tickedPaise(o, new Set(['l1']))).toBe(313_405)
    expect(tickedPaise(o, all(o))).toBe(427_405)
  })

  it('counts every piece of a line, and never divides by nothing', () => {
    const lines = [{ id: 'l1', quantity: 3, unitPricePaise: 10_000 }]
    expect(tickedPaise({ ...order, lines, totalPaise: 30_000 }, new Set(['l1']))).toBe(30_000)
    const free = [{ id: 'l1', quantity: 1, unitPricePaise: 0 }]
    expect(tickedPaise({ ...order, lines: free, totalPaise: 0 }, new Set(['l1']))).toBe(0)
  })

  it('always adds up to the total when everything is ticked', () => {
    for (let i = 1; i < 60; i++) {
      const o = {
        ...order,
        totalPaise: 449_900 - i * 7_331 + i * 13,
        shippingPaise: i * 13,
        paymentAdjustmentPaise: i % 2 ? i * -17 : 0,
      }
      expect(tickedPaise(o, all(o))).toBe(o.totalPaise)
    }
  })
})

describe('the amount that may be sent', () => {
  const p = { leftPaise: 100_000 }
  it('is never more than is left, nothing, or less than nothing', () => {
    expect(refundAmount(100_000, p)).toBe(100_000)
    for (const bad of [100_001, 0, -5, null, undefined, 10.5, Number.NaN])
      expect(refundAmount(bad, p)).toBeNull()
    expect(refundAmount(10, null)).toBeNull()
  })
})

describe('a refund with no clear answer', () => {
  const mark: RefundMark = {
    paymentId: 'p1',
    amountPaise: 329_900,
    way: 'original',
    before: ['old'],
    at: 1_000,
  }
  const soon = mark.at + 5_000
  const later = mark.at + SETTLE_MS

  it('is done once it is on the order, pending or not', () => {
    expect(markOutcome(mark, [back('new', 329_900, 'pending')], soon)).toBe('done')
    expect(markOutcome(mark, [back('new', 329_900, 'manual')], later)).toBe('done')
  })

  it('does not take an older or another refund for it', () => {
    const others = [back('old', 329_900), back('x', 100), back('y', 329_900, 'processed', 'p2')]
    expect(markOutcome(mark, others, soon)).toBe('waiting')
    expect(markOutcome(mark, others, later)).toBe('absent')
  })

  it('says when the gateway turned it down', () => {
    expect(markOutcome(mark, [back('new', 329_900, 'failed')], soon)).toBe('failed')
  })

  it('reads a saved one back, and never forgets one it cannot read', () => {
    expect(parseMark(JSON.stringify(mark))).toEqual(mark)
    expect(parseMark(null)).toBeNull()
    expect(parseMark('{"paymentId":1}')).toBe('unreadable')
    expect(parseMark('nonsense')).toBe('unreadable')
  })
})
