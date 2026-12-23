import { describe, expect, it } from 'vitest'
import {
  cheapestOffer,
  type EmiPaymentsView,
  emiForBuyer,
  emiOfferFor,
  emiOffersConfig,
  emiProviderStatus,
  parseEmiWidgetSettings,
  rupeesFieldPaise,
  velocityPartPaise,
  velocityPartsOf,
  velocityPlansFor,
  velocityTermsOf,
} from '../src/offer'

const terms = { parts: 3 as const, minPaise: null, maxPaise: null }

describe('Velocity plan maths', () => {
  it('splits the price into equal parts, each rounded up to the rupee', () => {
    expect(velocityPartPaise(1_000_000, 3)).toBe(333_400)
    expect(velocityPartPaise(1_200_000, 4)).toBe(300_000)
    expect(velocityPartPaise(999_999, 6)).toBe(166_700)
    expect(velocityPartPaise(30_000, 3)).toBe(10_000)
  })

  it('is No cost unless the shop adds a fee for paying with Velocity', () => {
    expect(velocityPlansFor(1_000_000, terms)).toEqual([
      { months: 3, monthlyPaise: 333_400, downPaymentPaise: null, noCost: true, extraPaise: null },
    ])
    expect(velocityPlansFor(1_000_000, terms, true)[0]?.noCost).toBe(false)
  })

  it('shows nothing outside the merchant’s order limits, or for no price', () => {
    const limited = { parts: 4 as const, minPaise: 200_000, maxPaise: 5_000_000 }
    expect(velocityPlansFor(199_900, limited)).toEqual([])
    expect(velocityPlansFor(200_000, limited)).toHaveLength(1)
    expect(velocityPlansFor(5_000_000, limited)).toHaveLength(1)
    expect(velocityPlansFor(5_000_100, limited)).toEqual([])
    expect(velocityPlansFor(0, terms)).toEqual([])
  })

  it('reads the plan and limits from the Velocity app’s saved text', () => {
    expect(velocityPartsOf('pay_in_6')).toBe(6)
    expect(velocityPartsOf('pay_in_5')).toBe(3)
    expect(velocityPartsOf(undefined)).toBe(3)
    expect(rupeesFieldPaise(' 25,000 ')).toBe(2_500_000)
    expect(rupeesFieldPaise('')).toBeNull()
    expect(rupeesFieldPaise('0')).toBeNull()
    expect(rupeesFieldPaise('12.5')).toBeNull()
    expect(
      velocityTermsOf({ emiType: 'pay_in_4', minOrderRupees: '1500', maxOrderRupees: '' }),
    ).toEqual({ parts: 4, minPaise: 150_000, maxPaise: null })
  })
})

describe('Velocity in the EMI & offers app', () => {
  const payments: EmiPaymentsView = {
    enabled: ['razorpay', 'velocity', 'snapmint'],
    methods: [{ id: 'emi', on: true }],
    providers: {
      razorpay: { keyId: 'rzp_test_abc' },
      snapmint: { merchantId: '2025' },
      velocity: { merchantId: 'M-1', emiType: 'pay_in_3', maxOrderRupees: '50000', mode: 'live' },
    },
  }

  it('is ready once connected with a merchant id', () => {
    expect(emiProviderStatus('velocity', payments)).toBe('ready')
    expect(
      emiProviderStatus('velocity', { ...payments, providers: { velocity: { merchantId: ' ' } } }),
    ).toBe('not-connected')
    expect(emiProviderStatus('velocity', { ...payments, enabled: ['razorpay'] })).toBe(
      'not-connected',
    )
  })

  it('shows only when ticked, with the plan, limits and fee from the Velocity app', () => {
    const off = emiOffersConfig(parseEmiWidgetSettings({ providers: ['razorpay'] }), payments)
    expect(off?.providers.map((p) => p.id)).toEqual(['razorpay'])
    const settings = parseEmiWidgetSettings({ providers: ['velocity', 'razorpay'] })
    expect(emiOffersConfig(settings, payments)?.providers).toEqual([
      expect.objectContaining({ id: 'razorpay' }),
      { id: 'velocity', parts: 3, minPaise: null, maxPaise: 5_000_000 },
    ])
    const fee = emiOffersConfig(settings, {
      ...payments,
      adjustments: { velocity: { value: 200 } },
    })
    expect(fee?.providers[1]).toMatchObject({ id: 'velocity', fee: true })
  })

  it('marks Velocity staff only on its Sandbox keys; Live shows to everyone', () => {
    const settings = parseEmiWidgetSettings({ providers: ['velocity'] })
    const sandbox = (mode?: string) =>
      emiOffersConfig(settings, {
        ...payments,
        providers: {
          ...payments.providers,
          velocity: { merchantId: 'M-1', ...(mode ? { mode } : {}) },
        },
      })?.providers[0]
    expect(sandbox('test')).toMatchObject({ id: 'velocity', staffOnly: true })
    // Saved before the mode field: Velocity's factory treats it as Sandbox too.
    expect(sandbox()).toMatchObject({ id: 'velocity', staffOnly: true })
    expect(sandbox('live')).not.toHaveProperty('staffOnly')
  })

  it('a shopper never sees a staff-only Velocity; staff do; others stay', () => {
    const both = parseEmiWidgetSettings({ providers: ['velocity', 'razorpay'] })
    const config = emiOffersConfig(both, {
      ...payments,
      providers: { ...payments.providers, velocity: { merchantId: 'M-1', mode: 'test' } },
    })
    expect(emiForBuyer(config, { staff: false })?.providers.map((p) => p.id)).toEqual(['razorpay'])
    expect(emiForBuyer(config, { staff: true })?.providers.map((p) => p.id)).toEqual([
      'razorpay',
      'velocity',
    ])
    const alone = emiOffersConfig(parseEmiWidgetSettings({ providers: ['velocity'] }), {
      ...payments,
      providers: { velocity: { merchantId: 'M-1', mode: 'test' } },
    })
    expect(emiForBuyer(alone, { staff: false })).toBeNull()
    const live = emiOffersConfig(both, payments)
    expect(emiForBuyer(live, { staff: false })).toBe(live)
  })

  it('lists both lenders in the sheet; the line names the lowest monthly plan, never Velocity', () => {
    const settings = parseEmiWidgetSettings({ providers: ['snapmint', 'velocity'] })
    const offer = emiOfferFor(emiOffersConfig(settings, payments), 1_000_000)
    expect(offer?.providers.map((p) => p.id)).toEqual(['snapmint', 'velocity'])
    expect(offer?.cheapest).toBe('snapmint')
    const velocityOnly = parseEmiWidgetSettings({ providers: ['velocity'] })
    const only = emiOfferFor(emiOffersConfig(velocityOnly, payments), 1_000_000)
    expect(only).toMatchObject({ cheapest: 'velocity', monthlyPaise: 333_400 })
    expect(emiOfferFor(emiOffersConfig(velocityOnly, payments), 6_000_000)).toBeNull()
  })

  it('picks Velocity as cheapest only when no provider has a monthly plan', () => {
    const v = {
      id: 'velocity' as const,
      monthlyPaise: 100,
      estimate: false,
      plans: [],
      razorpayKeyId: null,
    }
    const r = { ...v, id: 'razorpay' as const, monthlyPaise: 900 }
    expect(cheapestOffer([v, r])?.id).toBe('razorpay')
    expect(cheapestOffer([v])?.id).toBe('velocity')
  })
})
