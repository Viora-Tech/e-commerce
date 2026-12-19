import { describe, expect, it } from 'vitest'
import { dayTotals } from '../src/lib/day-totals'
import { istWeekday, ordinal, tabCount } from '../src/lib/format'
import { heroStatus, paidWith, rowChips } from '../src/lib/order-status'
import { changeByHour } from '../src/lib/sales-change'

const order = { status: 'open', paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' }

describe('order words', () => {
  it('shows money then parcel, and only Cancelled for a cancelled order', () => {
    expect(rowChips(order).map((c) => c.key)).toEqual(['paid', 'notShipped'])
    expect(rowChips({ ...order, status: 'cancelled' }).map((c) => c.key)).toEqual(['cancelled'])
  })

  it('says ready to ship only when the money is settled or it is COD', () => {
    expect(heroStatus(order)).toBe('readyToShip')
    expect(heroStatus({ ...order, paymentStatus: 'unpaid' })).toBe('unpaid')
    expect(heroStatus({ ...order, paymentStatus: 'unpaid', paymentMethod: 'cod' })).toBe(
      'readyToShip',
    )
    expect(heroStatus({ ...order, fulfillmentStatus: 'fulfilled' })).toBe('shipped')
  })

  it('names the way they paid only when the gateway said so', () => {
    expect(paidWith([{ status: 'captured', methodDetail: { kind: 'upi' } }])).toBe('upi')
    expect(paidWith([{ status: 'failed', methodDetail: { kind: 'upi' } }])).toBeNull()
    expect(paidWith([{ status: 'captured', methodDetail: null }])).toBeNull()
  })
})

describe('numbers', () => {
  it('adds up a day without cancelled and test orders', () => {
    const rows = [
      { totalPaise: 100, status: 'open' },
      { totalPaise: 900, status: 'cancelled' },
      { totalPaise: 500, status: 'open', isTest: true },
    ]
    expect(dayTotals(rows)).toEqual({ paise: 100, orders: 1 })
  })

  it('compares complete hours only', () => {
    expect(changeByHour([10, 20, 5], [10, 10, 500], 2)).toBe('+50%')
    expect(changeByHour([5, 0], [10, 0], 1)).toBe('-50%')
    expect(changeByHour([5, 0], [10, 0], 0)).toBeNull()
    expect(changeByHour([5, 0], [0, 9], 1)).toBeNull()
  })

  it('writes ordinals, counts and weekdays', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 102].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '102nd',
    ])
    expect([undefined, 0, 6, 1200].map(tabCount)).toEqual([undefined, undefined, '6', '999+'])
    // 18 Dec 2026, 20:00 UTC is already Saturday in India.
    expect(istWeekday(new Date('2026-12-18T20:00:00Z'))).toBe('saturday')
  })
})
