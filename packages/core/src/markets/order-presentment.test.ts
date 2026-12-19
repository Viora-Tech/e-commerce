/** SOURCE OF TRUTH: order presentment tests — WHAT: an order's amounts in the shopper's currency / WHY: the parts must add up to the total charged */
import { describe, expect, it } from 'vitest'
import { orderPresentment } from './order-presentment'

const usd = { currency: 'USD', rate: 0.012, adjustmentBp: 0, rounding: 'none' as const }
const money = {
  lines: [{ variantId: 'v1', unitPricePaise: 100_000, quantity: 2 }],
  subtotalPaise: 200_000,
  shippingPaise: 114_400,
  discountPaise: 0,
  taxPaise: 0,
  totalPaise: 314_400,
}

describe('orderPresentment', () => {
  it('is null in rupees', () => {
    expect(orderPresentment(null, money)).toBeNull()
    expect(orderPresentment({ ...usd, currency: 'INR', rate: 1 }, money)).toBeNull()
  })

  it('converts each figure the way the checkout summary shows it', () => {
    const p = orderPresentment(usd, money)
    expect(p).toMatchObject({
      presentmentCurrency: 'USD',
      presentmentSubtotalMinor: 2400,
      presentmentShippingMinor: 1373,
      presentmentTotalMinor: 3773,
      lineUnitMinor: [1200],
    })
  })

  it('a catalog fixed price moves the total with it', () => {
    const p = orderPresentment({ ...usd, fixedMinor: { v1: 1500 } }, money)
    expect(p?.lineUnitMinor).toEqual([1500])
    expect(p?.presentmentSubtotalMinor).toBe(3000)
    expect(p?.presentmentTotalMinor).toBe(3773 + 600)
  })
})
