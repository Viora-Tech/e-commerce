import { describe, expect, it, vi } from 'vitest'
import { retryUnsure } from '@/lib/api-error'
import {
  nextDelivery,
  nextJob,
  restockNow,
  visitBars,
  waitingRows,
  worthDoing,
} from '@/lib/home-rules'
import { monthSoFar, monthSpans, monthTone } from '@/lib/month-so-far'
import { scrollWatch } from '@/lib/scroll-watch'

describe('the next job', () => {
  it('books a pickup before packing more, and packs when no parcel waits', () => {
    expect(nextJob(9, 2)).toEqual({ kind: 'pickup', n: 2 })
    expect(nextJob(9, 0)).toEqual({ kind: 'ship', n: 9 })
  })

  it('says all caught up only when both counts are known to be zero', () => {
    expect(nextJob(0, 0)).toEqual({ kind: 'calm' })
    expect(nextJob(0, null)).toBeNull()
    expect(nextJob(null, 0)).toBeNull()
  })
})

describe('waiting for you', () => {
  it('keeps only what is there, the most urgent first', () => {
    expect(waitingRows({ failed: 1, chats: 0, returns: 3 })).toEqual([
      { key: 'failed', n: 1 },
      { key: 'returns', n: 3 },
    ])
  })

  it('is empty when a count was refused or nothing waits', () => {
    expect(waitingRows({ failed: 0, chats: undefined, returns: 0 })).toEqual([])
  })
})

const all = { baskets: true, products: true }
const baskets = {
  kind: 'abandoned_checkouts' as const,
  key: 'a',
  carts: 4,
  valuePaise: 5000,
}
const restock = {
  kind: 'restock_bestseller' as const,
  key: 'r',
  productId: 'p1',
  title: 'Mouse',
  imageUrl: null,
  available: 6,
  unitsSold: 30,
  daysLeft: 6,
}
const weak = {
  kind: 'weak_product_page' as const,
  key: 'w',
  productId: 'p2',
  title: 'Pad',
  imageUrl: null,
  sessions: 212,
  addToCarts: 2,
}
type Cards = Parameters<typeof worthDoing>[0]

describe('worth doing', () => {
  it('shows baskets and the best seller, and keeps the weak page for a quiet day', () => {
    const busy = worthDoing([weak, restock, baskets] as Cards, all)
    expect(busy.baskets).toBe(true)
    expect(busy.restock?.productId).toBe('p1')
    expect(busy.weak).toBeNull()
    expect(worthDoing([weak] as Cards, all).weak?.productId).toBe('p2')
  })

  it('offers no product to a role that cannot open products', () => {
    const none = worthDoing([weak, restock] as Cards, { baskets: true, products: false })
    expect(none).toEqual({ baskets: false, restock: null, weak: null })
  })
})

describe('the stock of a best seller', () => {
  const v = (onHand: number, reserved = 0, trackInventory = true) => ({
    onHand,
    reserved,
    trackInventory,
  })

  it('counts what can be sold now, and the days it lasts', () => {
    expect(restockNow(restock, [v(3, 1), v(2), v(99, 0, false)])).toEqual({ left: 4, days: 4 })
  })

  it('never goes under zero', () => {
    expect(restockNow(restock, [v(0, 2)])).toEqual({ left: 0, days: 0 })
  })

  it('goes away once the product was filled up or is not counted', () => {
    expect(restockNow(restock, [v(40)])).toBeNull()
    expect(restockNow(restock, [v(1, 0, false)])).toBeNull()
  })
})

describe('the next delivery', () => {
  const now = new Date('2026-12-20T09:00:00Z')

  it('takes the nearest date from today on', () => {
    const rows = [
      { id: 'late', expectedAt: '2026-12-18T00:00:00Z' },
      { id: 'far', expectedAt: '2026-12-29T00:00:00Z' },
      { id: 'near', expectedAt: '2026-12-21T00:00:00Z' },
      { id: 'open', expectedAt: null },
    ]
    expect(nextDelivery(rows, now)?.id).toBe('near')
  })

  it('counts one due earlier today, and is empty without dates', () => {
    expect(nextDelivery([{ expectedAt: '2026-12-19T19:00:00Z' }], now)).not.toBeNull()
    expect(nextDelivery([{ expectedAt: null }], now)).toBeNull()
  })
})

describe('the visit bars', () => {
  it('keeps the busiest minute of each stretch, the newest last', () => {
    const minutes = Array.from({ length: 30 }, (_, i) => i)
    expect(visitBars(minutes, 10)).toEqual([2, 5, 8, 11, 14, 17, 20, 23, 26, 29])
    expect(visitBars([], 10)).toEqual([])
  })
})

describe('month so far', () => {
  it('asks for the same days of last month', () => {
    expect(monthSpans(new Date('2026-12-20T09:00:00Z'))).toEqual({
      month: 11,
      previousMonth: 10,
      done: { from: '2026-12-01', to: '2026-12-19' },
      before: { from: '2026-11-01', to: '2026-11-19' },
      sameDay: '2026-11-20',
    })
  })

  it('has no finished days on the 1st, by the Indian clock', () => {
    const s = monthSpans(new Date('2026-12-31T19:00:00Z'))
    expect(s).toEqual({
      month: 0,
      previousMonth: 11,
      done: null,
      before: null,
      sameDay: '2026-12-01',
    })
  })

  it('takes the whole of a shorter month', () => {
    const s = monthSpans(new Date('2027-03-30T09:00:00Z'))
    expect(s.before).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(s.sameDay).toBeNull()
  })

  it('compares finished hours with finished hours', () => {
    const month = monthSoFar({
      done: 1000,
      today: 300,
      todayHours: [100, 100, 100],
      before: 900,
      sameDayHours: [50, 50, 700],
      hour: 2,
    })
    expect(month).toEqual({ now: 1300, previous: 1000, change: 20 })
  })

  it('gives no percent when last month had sold nothing', () => {
    const none = { done: 10, today: 0, todayHours: [], before: 0, sameDayHours: null, hour: 5 }
    expect(monthSoFar(none).change).toBeNull()
  })

  it('keeps a small fall calm', () => {
    expect([12, 0, -8, -10, -11].map(monthTone)).toEqual(['ok', 'idle', 'idle', 'idle', 'bad'])
  })
})

describe('the scroll watch', () => {
  it('sees nothing until it is released, then what is near', () => {
    const watch = scrollWatch()
    const look = vi.fn()
    watch.subscribe(look)
    watch.move({ top: 0, height: 800 })
    expect(watch.sees({ top: 100, height: 50 }, 280)).toBe(false)
    expect(look).not.toHaveBeenCalled()
    watch.release()
    watch.release()
    expect(look).toHaveBeenCalledTimes(1)
    expect(watch.sees({ top: 1000, height: 50 }, 280)).toBe(true)
    expect(watch.sees({ top: 1200, height: 50 }, 280)).toBe(false)
    watch.move({ top: 2000, height: 800 })
    expect(look).toHaveBeenCalledTimes(2)
    expect(watch.sees({ top: 1000, height: 50 }, 280)).toBe(false)
  })
})

describe('asking again', () => {
  it('never repeats a refusal', () => {
    expect(retryUnsure(0, { status: 403, code: 'FORBIDDEN' })).toBe(false)
    expect(retryUnsure(1, new Error('Network request failed'))).toBe(false)
  })
})
