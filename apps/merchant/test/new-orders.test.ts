import { describe, expect, it } from 'vitest'
import { firstAnnounce } from '../src/lib/alert-state'
import { arrivedOrders } from '../src/lib/new-orders'

const NOW = Date.parse('2026-12-20T12:00:00Z')
const order = (id: string, over = {}) => ({
  id,
  placedAt: '2026-12-20T11:59:00Z',
  status: 'open',
  isTest: false,
  totalPaise: 10_000,
  ...over,
})
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

describe('new orders found by the app', () => {
  it('names only what came in above the orders already seen', () => {
    const list = [order('c'), order('b'), order('a')]
    expect(ids(arrivedOrders(list, new Set(['a']), null, NOW))).toEqual(['c', 'b'])
    expect(arrivedOrders(list, new Set(['a', 'b', 'c']), null, NOW)).toEqual([])
  })

  it('stays quiet for test, cancelled and small orders', () => {
    const list = [
      order('t', { isTest: true }),
      order('x', { status: 'cancelled' }),
      order('s', { totalPaise: 100 }),
      order('ok'),
      order('a'),
    ]
    expect(ids(arrivedOrders(list, new Set(['a']), 5_000, NOW))).toEqual(['ok'])
  })

  it('does not ring for another store’s old orders, but does for a first order just placed', () => {
    const old = order('z', { placedAt: '2026-12-19T10:00:00Z' })
    expect(arrivedOrders([old], new Set(['a']), null, NOW)).toEqual([])
    expect(ids(arrivedOrders([order('first')], new Set(), null, NOW))).toEqual(['first'])
  })

  it('rings once when a push and the check find the same order', () => {
    expect([firstAnnounce('o1'), firstAnnounce('o1')]).toEqual([true, false])
  })
})
