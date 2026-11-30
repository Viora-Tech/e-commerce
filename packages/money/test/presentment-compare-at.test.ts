/** Markets › Catalogs compare-at prices: converted with the price, a fixed price's own, or none. */
import { describe, expect, it } from 'vitest'
import {
  type MarketPricing,
  presentmentCompareAtCents,
  presentmentCompareAtMinor,
} from '../src/presentment'

const usd: MarketPricing = { currency: 'USD', rate: 0.012, adjustmentBp: 0, rounding: 'none' }

describe('presentmentCompareAtMinor', () => {
  it('converts the rupee compare-at price like the price', () => {
    // ₹1,500 → $18.00 beside ₹1,000 → $12.00.
    expect(presentmentCompareAtMinor(150_000, 100_000, usd)).toBe(1800)
  })

  it('shows none at or below the price', () => {
    expect(presentmentCompareAtMinor(100_000, 100_000, usd)).toBeNull()
    expect(presentmentCompareAtMinor(null, 100_000, usd)).toBeNull()
  })

  it('shows none when the catalog leaves compare-at prices out', () => {
    expect(presentmentCompareAtMinor(150_000, 100_000, { ...usd, hideCompareAt: true })).toBeNull()
  })

  it('a fixed price shows its own compare-at price, or none', () => {
    const p = { ...usd, fixedMinor: { v1: 999, v2: 999 }, compareAtFixedMinor: { v1: 1499 } }
    expect(presentmentCompareAtMinor(150_000, 100_000, p, 'v1')).toBe(1499)
    expect(presentmentCompareAtMinor(150_000, 100_000, p, 'v2')).toBeNull()
    // A variant without a fixed price converts as before.
    expect(presentmentCompareAtMinor(150_000, 100_000, p, 'v3')).toBe(1800)
  })

  it('cents for Liquid: rupees stay paise without a market', () => {
    expect(presentmentCompareAtCents(150_000, 100_000, null)).toBe(150_000)
    expect(presentmentCompareAtCents(90_000, 100_000, null)).toBeNull()
    expect(presentmentCompareAtCents(150_000, 100_000, usd)).toBe(1800)
  })
})
