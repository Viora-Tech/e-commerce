import { describe, expect, it } from 'vitest'
import { ACTIVE_WINDOW_DAYS } from '@/data/customers'
import { customerGroup } from './customer-group'

const NOW = new Date('2026-11-29T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

describe('customerGroup', () => {
  it('calls someone with no orders new', () => {
    expect(customerGroup({ orderCount: 0, lastOrderAt: null }, NOW)).toEqual({ kind: 'new' })
  })

  it('calls a first-time buyer new', () => {
    expect(customerGroup({ orderCount: 1, lastOrderAt: daysAgo(3) }, NOW)).toEqual({ kind: 'new' })
  })

  it('calls a second order returning', () => {
    expect(customerGroup({ orderCount: 2, lastOrderAt: daysAgo(10) }, NOW)).toEqual({
      kind: 'returning',
    })
  })

  it('calls three or more recent orders loyal', () => {
    expect(customerGroup({ orderCount: 5, lastOrderAt: daysAgo(1).toISOString() }, NOW)).toEqual({
      kind: 'loyal',
      orders: 5,
    })
  })

  it('puts anyone quiet for the active window at risk, however many orders', () => {
    expect(customerGroup({ orderCount: 8, lastOrderAt: daysAgo(ACTIVE_WINDOW_DAYS) }, NOW)).toEqual(
      { kind: 'atRisk', days: ACTIVE_WINDOW_DAYS },
    )
    expect(customerGroup({ orderCount: 1, lastOrderAt: daysAgo(200) }, NOW)).toEqual({
      kind: 'atRisk',
      days: 200,
    })
  })

  it('keeps a customer one day inside the window out of at risk', () => {
    expect(
      customerGroup({ orderCount: 3, lastOrderAt: daysAgo(ACTIVE_WINDOW_DAYS - 1) }, NOW).kind,
    ).toBe('loyal')
  })
})
