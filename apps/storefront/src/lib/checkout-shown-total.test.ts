/** SOURCE OF TRUTH: tests for the total Pay sends and the message of a stopped Pay — WHAT: what was on screen, in rupees and in a market's currency, and that the total a message named can be paid / WHY: a wrong figure here stops a sale or hides a price rise */
import { TotalWentUp } from '@commerce/core'
import type { MarketPricing } from '@commerce/money'
import { describe, expect, it } from 'vitest'
import { shownOnPay } from './checkout-shown-total'
import { totalChangedResult } from './checkout-total-changed'

const cart = {
  subtotalPaise: 900_000,
  lines: [{ variantId: 'v1', unitPricePaise: 900_000, quantity: 1, linePaise: 900_000 }] as never,
}
const usd: MarketPricing = { currency: 'USD', rate: 0.012, adjustmentBp: 0, rounding: 'none' }
const totals = { totalPaise: 900_000, payNowPaise: 200_000 }
const screen = { cart, totals, pricing: null, payment: 'razorpay', problem: null }
const inDollars = { currency: 'USD', totalMinor: 12_000, payNowMinor: 12_000 }

describe('shownOnPay', () => {
  it('sends the total and the amount on the Pay button', () => {
    expect(shownOnPay(screen)).toEqual({ ...totals, market: null })
  })

  it('adds them as the summary reads them in a market, fixed catalog prices included', () => {
    expect(shownOnPay({ ...screen, pricing: usd }).market).toEqual({
      currency: 'USD',
      totalMinor: 10_800,
      payNowMinor: 2_400,
    })
    const fixed = { ...usd, fixedMinor: { v1: 9_900 } }
    expect(shownOnPay({ ...screen, pricing: fixed }).market?.totalMinor).toBe(9_900)
  })

  it('counts the total a stopped Pay named as shown, for that way to pay only', () => {
    const problem = totalChangedResult(
      new TotalWentUp({ totalPaise: 1_000_000, payNowPaise: 300_000 }, 'total'),
      'razorpay',
    )
    expect(shownOnPay({ ...screen, problem: problem ?? null })).toMatchObject({
      totalPaise: 1_000_000,
      payNowPaise: 300_000,
    })
    expect(shownOnPay({ ...screen, problem: problem ?? null, payment: 'cod' })).toMatchObject(totals)
    expect(shownOnPay({ ...screen, problem: 'Pick a shipping option' })).toMatchObject(totals)
  })

  it('does the same in the currency of the market', () => {
    const now = { totalPaise: 1_000_000, payNowPaise: 1_000_000, market: inDollars }
    const problem = totalChangedResult(new TotalWentUp(now, 'total'), 'razorpay') ?? null
    expect(shownOnPay({ ...screen, pricing: usd, problem }).market).toEqual(inDollars)
  })
})

describe('totalChangedResult', () => {
  const now = { totalPaise: 1_000_000, payNowPaise: 300_000 }
  const words = (err: TotalWentUp, locale?: string) => {
    const r = totalChangedResult(err, 'cod', locale)
    return r && 'error' in r ? r.error : null
  }

  it('names the new total, or the new amount to pay now', () => {
    expect(words(new TotalWentUp(now, 'total'))).toBe(
      'The total changed to ₹10,000. Please check it and pay again.',
    )
    expect(words(new TotalWentUp(now, 'payNow'))).toBe(
      'The amount to pay now changed to ₹3,000. Please check it and pay again.',
    )
  })

  it('names it in the currency it is charged in, and in Hindi for a Hindi market', () => {
    expect(words(new TotalWentUp({ ...now, market: inDollars }, 'total'))).toContain('$120. ')
    expect(words(new TotalWentUp(now, 'total'), 'hi')).toContain('कुल रकम बदलकर ₹10,000')
  })

  it('leaves every other error alone', () => {
    expect(totalChangedResult(new Error('boom'), 'cod')).toBeNull()
  })
})
