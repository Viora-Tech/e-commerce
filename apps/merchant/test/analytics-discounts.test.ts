import { describe, expect, it } from 'vitest'
import { discountsCopy } from '@/data/discounts'
import { type ActivityEvent, attentionItems, eventDays } from '@/lib/activity'
import {
  bestBar,
  changePercent,
  changePoints,
  rangeDays,
  salesBars,
  signed,
} from '@/lib/analytics-range'
import { discountValue, quickCode, quickDiscount } from '@/lib/discount-words'
import { barWhen } from '@/lib/format'

describe('analytics range', () => {
  it('counts store days with today included, across the UTC date line', () => {
    const now = new Date('2026-12-18T20:00:00Z') // 1:30 am on 19 Dec in India
    expect(rangeDays('today', now)).toEqual({ from: '2026-12-19', to: '2026-12-19' })
    expect(rangeDays('7d', now)).toEqual({ from: '2026-12-13', to: '2026-12-19' })
  })

  it('keeps every sale when long ranges become weeks', () => {
    const labels = Array.from({ length: 90 }, (_, i) => `d${i}`)
    const bars = salesBars(
      labels,
      labels.map(() => 1),
      false,
    )
    expect(bars).toHaveLength(13)
    expect(bars.at(-1)).toEqual({ key: 'd83', kind: 'week', value: 7 })
    expect(bars.reduce((sum, b) => sum + b.value, 0)).toBe(90)
  })

  it('finds the best bar, and none when nothing sold', () => {
    const bars = salesBars(['0', '1', '2'], [0, 9, 9], true)
    expect(bestBar(bars)).toBe(1)
    expect(bestBar(salesBars(['0'], [0], true))).toBe(-1)
    expect(bars[1]?.kind).toBe('hour')
  })

  it('changes like the admin does', () => {
    expect(changePercent(120, 100)).toBe(20)
    expect(changePercent(120, 0)).toBeNull()
    expect(changePoints(2.5, 2.1)).toBe(0.4)
    expect([signed(3), signed(-3), signed(0)]).toEqual(['+3', '-3', '0'])
  })

  it('says a bar’s time in words', () => {
    expect(barWhen({ key: '0', kind: 'hour' })).toBe('12 am')
    expect(barWhen({ key: '14', kind: 'hour' })).toBe('2 pm')
    expect(barWhen({ key: '2026-12-14', kind: 'day' })).toBe('14 Dec')
  })
})

describe('discounts', () => {
  it('reads a value in words', () => {
    expect(discountValue({ method: 'percent', value: 1250 }, discountsCopy.value)).toBe('12.5% off')
    expect(discountValue({ method: 'fixed', value: 20000 }, discountsCopy.value)).toBe('₹200 off')
    expect(discountValue({ method: 'free_shipping', value: 0 }, discountsCopy.value)).toBe(
      'Free shipping',
    )
  })

  it('makes a code without look-alike letters that works once for a day', () => {
    expect(quickCode()).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
    const now = new Date('2026-12-19T10:00:00Z')
    const input = quickDiscount('rupees', 'ABCD2345', now)
    expect(input).toMatchObject({ kind: 'code', code: 'ABCD2345', value: 20000, usageLimit: 1 })
    expect(input.endsAt.toISOString()).toBe('2026-12-20T10:00:00.000Z')
  })
})

describe('notifications', () => {
  it('drops the zeros and puts money first', () => {
    const none = {
      refundsFailed: 0,
      refundsNeeded: 0,
      outOfStock: 0,
      lowStock: 0,
      returnsRequested: 0,
      mediaFailed: 0,
      inboxUnread: 0,
      emailsStopped: 0,
    }
    expect(attentionItems(none)).toEqual([])
    expect(attentionItems({ ...none, lowStock: 3, refundsFailed: 1 }).map((a) => a.key)).toEqual([
      'refundsFailed',
      'lowStock',
    ])
  })

  it('groups events by the store’s days', () => {
    const now = new Date('2026-12-19T10:00:00Z')
    const at = (iso: string): ActivityEvent => ({ kind: 'return', id: iso, at: iso, number: 1 })
    const days = eventDays(
      [at('2026-12-19T09:00:00Z'), at('2026-12-18T09:00:00Z'), at('2026-12-14T09:00:00Z')],
      now,
    )
    expect(days.map((d) => d.key)).toEqual(['today', 'yesterday', 'earlier'])
  })
})
