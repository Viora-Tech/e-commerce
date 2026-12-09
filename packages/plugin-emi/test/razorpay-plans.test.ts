import { describe, expect, it } from 'vitest'
import { emiOfferFor, withRazorpayTerms } from '../src/offer-for'
import {
  bestPlanPerTenure,
  parseRazorpayEmiPlans,
  razorpayBanksFor,
  razorpayMethodsUrl,
  razorpayMonthlyPaise,
} from '../src/razorpay-plans'

// Shaped as Razorpay's Methods API sample (`emi_plans`, amounts in paise, yearly rates).
const methods = {
  card: true,
  emi: true,
  emi_plans: {
    HDFC: { min_amount: 300_000, plans: { '3': 15, '6': 15, '12': 16 } },
    ICIC: { min_amount: 150_000, plans: { '6': 13.99, '3': 0 } },
    HDFC_DC: { min_amount: 500_000, plans: { '3': 16 } },
    'bad code!': { min_amount: 1, plans: { '3': 12 } },
    KKBK: { min_amount: 300_000, plans: { '0': 12, x: 'y', '3': -1 } },
  },
}

describe('Razorpay card EMI plans', () => {
  it('reads banks, tenures and rates; drops unreadable codes and plans', () => {
    const banks = parseRazorpayEmiPlans(methods)
    expect(banks?.map((b) => b.code)).toEqual(['HDFC', 'ICIC', 'HDFC_DC'])
    expect(banks?.[1]).toEqual({
      code: 'ICIC',
      minAmountPaise: 150_000,
      plans: [
        { months: 3, ratePct: 0 },
        { months: 6, ratePct: 13.99 },
      ],
    })
    expect(parseRazorpayEmiPlans({ card: true })).toBeNull()
    expect(parseRazorpayEmiPlans('nope')).toBeNull()
  })

  it('builds the Methods API URL only for a public rzp_ key id', () => {
    expect(razorpayMethodsUrl('rzp_live_AbC123xyz')).toBe(
      'https://api.razorpay.com/v1/methods?key_id=rzp_live_AbC123xyz',
    )
    expect(razorpayMethodsUrl('rzp_live_abc&x=1')).toBeNull()
    expect(razorpayMethodsUrl('secret')).toBeNull()
    expect(razorpayMethodsUrl(null)).toBeNull()
  })

  it('works out the monthly amount on a reducing balance, price ÷ months at 0%', () => {
    // ₹10,000 at 15% p.a. for 3 months: ₹3,417.01 a month.
    expect(razorpayMonthlyPaise(1_000_000, 15, 3)).toBe(341_701)
    expect(razorpayMonthlyPaise(1_000_000, 0, 3)).toBe(333_334)
  })

  it('lists the banks for a price, credit and debit apart, with interest and no-cost plans', () => {
    const terms = parseRazorpayEmiPlans(methods) ?? []
    const banks = razorpayBanksFor(400_000, terms)
    // HDFC debit card EMI starts at ₹5,000: not for ₹4,000.
    expect(banks.map((b) => [b.code, b.debit])).toEqual([
      ['HDFC', false],
      ['ICIC', false],
    ])
    const hdfc3 = banks[0]?.plans[0]
    expect(hdfc3).toMatchObject({ months: 3, ratePct: 15, noCost: false })
    expect(hdfc3?.extraPaise).toBe((hdfc3?.monthlyPaise ?? 0) * 3 - 400_000)
    expect(banks[1]?.plans[0]).toMatchObject({
      months: 3,
      ratePct: 0,
      noCost: true,
      extraPaise: null,
    })
    // The line names the cheapest monthly across banks, one plan per tenure.
    expect(bestPlanPerTenure(banks).map((p) => [p.months, p.ratePct])).toEqual([
      [3, 0],
      [6, 13.99],
      [12, 16],
    ])
  })

  it('gives Razorpay real plans and banks in the offer once its terms are read', () => {
    const config = withRazorpayTerms(
      { minPricePaise: 0, providers: [{ id: 'razorpay', razorpayKeyId: 'rzp_test_abc123' }] },
      parseRazorpayEmiPlans(methods),
    )
    const offer = emiOfferFor(config, 400_000)
    const razorpay = offer?.providers[0]
    expect(razorpay?.estimate).toBe(false)
    expect(razorpay?.banks?.map((b) => b.code)).toEqual(['HDFC', 'ICIC'])
    expect(offer?.monthlyPaise).toBe(
      Math.min(...(razorpay?.plans ?? []).map((p) => p.monthlyPaise)),
    )
    // Below every bank's minimum: Razorpay has nothing for the price.
    expect(emiOfferFor(config, 100_000)).toBeNull()
    // Unread terms: the estimate as before.
    const estimate = emiOfferFor(
      { minPricePaise: 0, providers: [{ id: 'razorpay', razorpayKeyId: null }] },
      400_000,
    )
    expect(estimate?.providers[0]?.estimate).toBe(true)
    expect(estimate?.providers[0]?.banks).toBeUndefined()
  })

  it('reads American Express like any credit bank: its ₹5,000 minimum and two rates', () => {
    // Waimers' live Methods API, 9 Dec 2026: AMEX 14% to 12 months, 15% for 18 and 24.
    const terms = parseRazorpayEmiPlans({
      emi_plans: {
        AMEX: {
          min_amount: 500_000,
          plans: { '12': 14, '18': 15, '24': 15, '3': 14, '6': 14, '9': 14 },
        },
      },
    })
    expect(terms).toEqual([
      {
        code: 'AMEX',
        minAmountPaise: 500_000,
        plans: [
          { months: 3, ratePct: 14 },
          { months: 6, ratePct: 14 },
          { months: 9, ratePct: 14 },
          { months: 12, ratePct: 14 },
          { months: 18, ratePct: 15 },
          { months: 24, ratePct: 15 },
        ],
      },
    ])
    // Below its minimum it is not listed; at ₹10,999 the sheet's figures (3 months ₹3,752,
    // ₹258 interest; 24 months ₹533).
    expect(razorpayBanksFor(499_900, terms ?? [])).toEqual([])
    const [amex] = razorpayBanksFor(1_099_900, terms ?? [])
    expect(amex?.debit).toBe(false)
    expect(amex?.plans[0]).toMatchObject({ months: 3, ratePct: 14, noCost: false })
    expect(Math.round((amex?.plans[0]?.monthlyPaise ?? 0) / 100)).toBe(3_752)
    expect(Math.round((amex?.plans[0]?.extraPaise ?? 0) / 100)).toBe(258)
    expect(Math.round((amex?.plans[5]?.monthlyPaise ?? 0) / 100)).toBe(533)
  })
})
