import { describe, expect, it } from 'vitest'
import { emiShowsFrom, explainEmiFor } from '../src/explain'
import {
  defaultEmiWidgetSettings,
  type EmiPaymentsView,
  type EmiWidgetSettings,
} from '../src/offer'

const allThree: EmiPaymentsView = {
  enabled: ['razorpay', 'cashfree', 'snapmint', 'cod'],
  methods: [
    { id: 'upi', on: true },
    { id: 'emi', on: true },
  ],
  providers: {
    razorpay: { keyId: 'rzp_test_abc123' },
    snapmint: { merchantId: '2025', merchantKey: 'enc:key', merchantToken: 'enc:token' },
  },
}

/** Waimers on 10 Dec 2026: lowest price ₹1,000, Razorpay card EMI from ₹3,000, Snapmint ₹1,500. */
const waimers: EmiWidgetSettings = {
  ...defaultEmiWidgetSettings,
  providers: ['razorpay', 'snapmint'],
}

const stateOf = (e: ReturnType<typeof explainEmiFor>, id: string) =>
  e.providers.find((p) => p.id === id)?.state

describe('emiShowsFrom', () => {
  it('names the higher of the lowest price and each provider’s own amount', () => {
    expect(emiShowsFrom(waimers)).toEqual([
      { id: 'razorpay', fromPaise: 300_000, raised: true },
      { id: 'snapmint', fromPaise: 150_000, raised: true },
    ])
  })

  it('Cashfree has no amount of its own and the lowest price wins when higher', () => {
    const s = { ...waimers, providers: ['razorpay', 'cashfree'] as const, minPricePaise: 500_000 }
    expect(emiShowsFrom({ ...s, providers: [...s.providers] })).toEqual([
      { id: 'razorpay', fromPaise: 500_000, raised: false },
      { id: 'cashfree', fromPaise: 500_000, raised: false },
    ])
  })
})

describe('explainEmiFor', () => {
  it('a ₹2,999 product: Snapmint shows, Razorpay is below its own minimum', () => {
    const e = explainEmiFor(waimers, allThree, 299_900)
    expect(e.blocked).toBeNull()
    expect(stateOf(e, 'snapmint')).toBe('shows')
    expect(e.providers.find((p) => p.id === 'razorpay')).toEqual({
      id: 'razorpay',
      state: 'below-min',
      minPaise: 300_000,
    })
    expect(stateOf(e, 'cashfree')).toBe('not-ticked')
    expect(e.offer?.providers.map((p) => p.id)).toEqual(['snapmint'])
  })

  it('below the lowest product price nothing shows, but each provider still says why', () => {
    const e = explainEmiFor(waimers, allThree, 90_000)
    expect(e.blocked).toBe('below-lowest')
    expect(e.offer).toBeNull()
    expect(stateOf(e, 'razorpay')).toBe('below-min')
  })

  it('app off and product page off block the page', () => {
    expect(explainEmiFor({ ...waimers, enabled: false }, allThree, 500_000).blocked).toBe('off')
    const hidden = {
      ...waimers,
      placements: { ...waimers.placements, productPage: false },
    }
    const e = explainEmiFor(hidden, allThree, 500_000)
    expect(e.blocked).toBe('product-page-off')
    expect(e.offer).toBeNull()
    expect(stateOf(e, 'razorpay')).toBe('shows')
  })

  it('says when a provider is not connected or EMI is off at checkout', () => {
    const noEmi = { ...allThree, methods: [{ id: 'emi' as const, on: false }] }
    expect(stateOf(explainEmiFor(waimers, noEmi, 500_000), 'razorpay')).toBe('emi-off-at-checkout')
    const noSnap = { ...allThree, enabled: ['razorpay'] }
    expect(stateOf(explainEmiFor(waimers, noSnap, 500_000), 'snapmint')).toBe('not-connected')
  })

  it('the offer is what emiOfferFor gives the storefront', () => {
    const e = explainEmiFor(waimers, allThree, 500_000)
    expect(e.offer?.amountPaise).toBe(500_000)
    expect(e.offer?.providers.map((p) => p.id)).toEqual(['razorpay', 'snapmint'])
  })
})
