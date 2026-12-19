/** SOURCE OF TRUTH: presentment charge tests — WHAT: what is charged and refunded in a market currency / WHY: a part payment or refund must be in proportion to the rupee amount */
import { describe, expect, it } from 'vitest'
import {
  attemptPresentment,
  gatewayAmountShort,
  paiseFromGateway,
  refundPresentment,
} from './presentment-charge'

const usOrder = { totalPaise: 294_300, presentmentCurrency: 'USD', presentmentTotalMinor: 4455 }
const usPayment = { amountPaise: 294_300, currency: 'USD', amountMinor: 4455 }

describe('payments in a market currency', () => {
  it('charges the whole order its presentment total, a part in proportion', () => {
    expect(attemptPresentment(usOrder, 294_300)).toEqual({ currency: 'USD', amountMinor: 4455 })
    expect(attemptPresentment(usOrder, 147_150)).toEqual({ currency: 'USD', amountMinor: 2228 })
  })

  it('charges rupees for an Indian order, an old order, or a three-decimal currency', () => {
    expect(attemptPresentment({ ...usOrder, presentmentCurrency: null }, 100)).toBeNull()
    expect(attemptPresentment({ ...usOrder, presentmentCurrency: 'INR' }, 100)).toBeNull()
    expect(attemptPresentment({ ...usOrder, presentmentTotalMinor: null }, 100)).toBeNull()
    expect(attemptPresentment({ ...usOrder, presentmentCurrency: 'KWD' }, 100)).toBeNull()
  })

  it('part refunds add up to exactly what was charged', () => {
    const a = refundPresentment(usPayment, 0, 100_000)
    const b = refundPresentment(usPayment, 100_000, 100_000)
    const c = refundPresentment(usPayment, 200_000, 94_300)
    expect((a?.amountMinor ?? 0) + (b?.amountMinor ?? 0) + (c?.amountMinor ?? 0)).toBe(4455)
    expect(refundPresentment({ amountPaise: 100, currency: 'INR', amountMinor: null }, 0, 50)).toBe(
      null,
    )
  })

  it('books a gateway refund in cents as rupees at the payment rate', () => {
    expect(paiseFromGateway(usPayment, 4455)).toBe(294_300)
    expect(paiseFromGateway(usPayment, 1000)).toBe(66_061)
    expect(paiseFromGateway({ amountPaise: 500, currency: 'INR', amountMinor: null }, 300)).toBe(
      300,
    )
  })

  it('compares a capture with the attempt in its own currency', () => {
    expect(gatewayAmountShort(usPayment, 4455, 'USD')).toBe(false)
    expect(gatewayAmountShort(usPayment, 4454, 'USD')).toBe(true)
    // Dollars reported as rupees, or the wrong currency, never pass.
    expect(gatewayAmountShort(usPayment, 294_300, 'INR')).toBe(true)
    expect(gatewayAmountShort(usPayment, 4455, undefined)).toBe(true)
    const inr = { amountPaise: 500_000, currency: 'INR', amountMinor: null }
    expect(gatewayAmountShort(inr, 500_000, undefined)).toBe(false)
    expect(gatewayAmountShort(inr, 500_000, 'USD')).toBe(true)
    expect(gatewayAmountShort(inr, 100, 'INR')).toBe(true)
  })
})
