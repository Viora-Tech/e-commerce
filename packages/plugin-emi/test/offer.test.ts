import { describe, expect, it } from 'vitest'
import {
  applyEmiSettingsPatch,
  cheapestOffer,
  defaultEmiWidgetSettings,
  type EmiPaymentsView,
  EmiWidgetSettingsPatchSchema,
  emiDisplayOf,
  emiOfferFor,
  emiOffersConfig,
  emiProviderStatus,
  emiReadiness,
  parseEmiWidgetSettings,
  providerOfferFor,
  razorpayKeyIdOf,
  snapmintMerchantIdOf,
  withRazorpayTerms,
  withSnapmintTerms,
} from '../src/offer'

const emiOn = [
  { id: 'upi', on: true },
  { id: 'emi', on: true },
] as const

const razorpayWithEmi: EmiPaymentsView = {
  enabled: ['razorpay', 'cod'],
  methods: [...emiOn],
  providers: { razorpay: { keyId: 'rzp_test_abc123' } },
}

const allThree: EmiPaymentsView = {
  enabled: ['razorpay', 'cashfree', 'snapmint', 'cod'],
  methods: [...emiOn],
  providers: {
    razorpay: { keyId: 'rzp_test_abc123', keySecret: 'enc:secret' },
    snapmint: { merchantId: '2025', merchantKey: 'enc:key', merchantToken: 'enc:token' },
  },
}

/** Snapmint's sandbox plan (2 months, a third now) and a no-cost 3 and costed 6 month pair. */
const snapmintTerms = [
  {
    months: 3,
    downPaymentPercent: 25,
    instalmentPercent: 25,
    minRupees: 199,
    maxRupees: 100_000,
  },
  {
    months: 6,
    downPaymentPercent: 25,
    instalmentPercent: 12.54,
    minRupees: 5_000,
    maxRupees: 100_000,
  },
]

describe('settings', () => {
  it('defaults: on, Razorpay, from ₹1,000; card EMI from ₹3,000, no No Cost EMI months', () => {
    expect(defaultEmiWidgetSettings).toEqual({
      enabled: true,
      providers: ['razorpay'],
      minPricePaise: 100_000,
      razorpay: {
        credit: true,
        debit: true,
        cardless: true,
        payLater: false,
        minOrderPaise: 300_000,
        noCostMonths: [],
      },
      snapmint: { minOrderPaise: 150_000, showDownPayment: true },
      placements: {
        productPage: true,
        cart: true,
        checkout: true,
        tiles: false,
        offersLine: false,
        securedBy: true,
      },
      offersText: '',
      offers: {
        payment: false,
        bankOffers: [],
        discounts: false,
        codeIds: [],
        freeShipping: false,
      },
    })
  })

  it('reads settings saved before 9 Dec 2026 with the new groups at their defaults', () => {
    const old = parseEmiWidgetSettings({
      enabled: false,
      providers: ['snapmint', 'razorpay'],
      minPricePaise: 250_000,
    })
    expect(old).toEqual({
      ...defaultEmiWidgetSettings,
      enabled: false,
      providers: ['razorpay', 'snapmint'],
      minPricePaise: 250_000,
    })
  })

  it('fills a partly saved group with defaults and keeps No Cost months tidy', () => {
    const parsed = parseEmiWidgetSettings({
      razorpay: { debit: false, noCostMonths: [12, 3, 3] },
      placements: { tiles: true },
    })
    expect(parsed.razorpay).toEqual({
      ...defaultEmiWidgetSettings.razorpay,
      debit: false,
      noCostMonths: [3, 12],
    })
    expect(parsed.placements).toEqual({ ...defaultEmiWidgetSettings.placements, tiles: true })
    expect(
      EmiWidgetSettingsPatchSchema.safeParse({ razorpay: { noCostMonths: [4] } }).success,
    ).toBe(false)
  })

  it('falls back to defaults on garbage', () => {
    expect(parseEmiWidgetSettings(null)).toEqual(defaultEmiWidgetSettings)
    expect(parseEmiWidgetSettings({ gateway: 'paypal' })).toEqual(defaultEmiWidgetSettings)
    expect(parseEmiWidgetSettings({ minPricePaise: -5 })).toEqual(defaultEmiWidgetSettings)
    expect(parseEmiWidgetSettings({ providers: ['paypal'] })).toEqual(defaultEmiWidgetSettings)
  })

  it('reads the old single gateway as a list of that one provider', () => {
    expect(
      parseEmiWidgetSettings({ enabled: false, gateway: 'cashfree', minPricePaise: 500_000 }),
    ).toEqual({
      ...defaultEmiWidgetSettings,
      enabled: false,
      providers: ['cashfree'],
      minPricePaise: 500_000,
    })
    expect(parseEmiWidgetSettings({ gateway: 'razorpay' })).toEqual(defaultEmiWidgetSettings)
  })

  it('a saved list wins over a leftover gateway, and nothing else leaks through', () => {
    const parsed = parseEmiWidgetSettings({ gateway: 'cashfree', providers: ['snapmint'] })
    expect(parsed).toEqual({ ...defaultEmiWidgetSettings, providers: ['snapmint'] })
    expect(parsed).not.toHaveProperty('gateway')
  })

  it('keeps an empty list (every provider unticked)', () => {
    expect(parseEmiWidgetSettings({ providers: [] }).providers).toEqual([])
  })

  it('stores each provider once, in a fixed order', () => {
    expect(
      parseEmiWidgetSettings({ providers: ['cashfree', 'snapmint', 'razorpay', 'snapmint'] })
        .providers,
    ).toEqual(['razorpay', 'snapmint', 'cashfree'])
  })

  it('a save of the old shape is written in the new one', () => {
    const old = parseEmiWidgetSettings({ gateway: 'cashfree' })
    expect(applyEmiSettingsPatch(old, { providers: ['cashfree', 'snapmint'] })).toEqual({
      ...defaultEmiWidgetSettings,
      providers: ['snapmint', 'cashfree'],
    })
  })

  it('a partial save keeps what was saved before (no defaults leak in)', () => {
    const saved = {
      ...defaultEmiWidgetSettings,
      enabled: false,
      providers: ['cashfree' as const],
      minPricePaise: 500_000,
    }
    const patch = EmiWidgetSettingsPatchSchema.parse({ minPricePaise: 200_000 })
    expect(patch).toEqual({ minPricePaise: 200_000 })
    expect(applyEmiSettingsPatch(saved, patch)).toEqual({ ...saved, minPricePaise: 200_000 })
    expect(applyEmiSettingsPatch(saved, { enabled: undefined })).toEqual(saved)
  })

  it('rejects a negative or fractional minimum, and an unknown provider', () => {
    expect(EmiWidgetSettingsPatchSchema.safeParse({ minPricePaise: -1 }).success).toBe(false)
    expect(EmiWidgetSettingsPatchSchema.safeParse({ minPricePaise: 1.5 }).success).toBe(false)
    expect(EmiWidgetSettingsPatchSchema.safeParse({ providers: ['paypal'] }).success).toBe(false)
  })
})

describe('readiness', () => {
  it('ready when on, a ticked provider enabled and EMI on at checkout', () => {
    expect(emiReadiness(defaultEmiWidgetSettings, razorpayWithEmi)).toBe('ready')
  })

  it('off wins over everything else', () => {
    expect(emiReadiness({ ...defaultEmiWidgetSettings, enabled: false }, razorpayWithEmi)).toBe(
      'off',
    )
  })

  it('says so when nothing is ticked', () => {
    expect(emiReadiness({ ...defaultEmiWidgetSettings, providers: [] }, razorpayWithEmi)).toBe(
      'no-provider',
    )
  })

  it('needs a ticked provider connected', () => {
    const cashfree = { ...defaultEmiWidgetSettings, providers: ['cashfree' as const] }
    expect(emiReadiness(cashfree, razorpayWithEmi)).toBe('not-ready')
    expect(emiProviderStatus('cashfree', razorpayWithEmi)).toBe('not-connected')
  })

  it('card EMI needs EMI on at checkout; Snapmint does not', () => {
    const payments = { ...allThree, methods: [{ id: 'emi' as const, on: false }] }
    expect(emiProviderStatus('razorpay', payments)).toBe('emi-off-at-checkout')
    expect(emiProviderStatus('snapmint', payments)).toBe('ready')
    const both = {
      ...defaultEmiWidgetSettings,
      providers: ['razorpay' as const, 'snapmint' as const],
    }
    expect(emiReadiness(both, payments)).toBe('ready')
  })

  it('Snapmint needs its merchant id saved as well as switched on', () => {
    const noId = { ...allThree, providers: { snapmint: { merchantKey: 'enc:key' } } }
    expect(emiProviderStatus('snapmint', noId)).toBe('not-connected')
    const off = { ...allThree, enabled: ['razorpay'] }
    expect(emiProviderStatus('snapmint', off)).toBe('not-connected')
  })

  it('honours the older Razorpay EMI switch on stores without a method row', () => {
    const legacy: EmiPaymentsView = {
      enabled: ['razorpay'],
      providers: { razorpay: { keyId: 'rzp_live_x', enableEmi: 'true' } },
    }
    expect(emiReadiness(defaultEmiWidgetSettings, legacy)).toBe('ready')
    const off = { ...legacy, providers: { razorpay: { keyId: 'rzp_live_x' } } }
    expect(emiReadiness(defaultEmiWidgetSettings, off)).toBe('not-ready')
  })
})

describe('public ids only', () => {
  it('uses the Razorpay key id only when Razorpay is ticked', () => {
    expect(razorpayKeyIdOf(defaultEmiWidgetSettings, razorpayWithEmi)).toBe('rzp_test_abc123')
    const cashfree = { ...defaultEmiWidgetSettings, providers: ['cashfree' as const] }
    expect(razorpayKeyIdOf(cashfree, razorpayWithEmi)).toBeNull()
  })

  it('ignores a missing or malformed Razorpay key id', () => {
    const noKey = { ...razorpayWithEmi, providers: {} }
    expect(razorpayKeyIdOf(defaultEmiWidgetSettings, noKey)).toBeNull()
    const bad = { ...razorpayWithEmi, providers: { razorpay: { keyId: 'secret' } } }
    expect(razorpayKeyIdOf(defaultEmiWidgetSettings, bad)).toBeNull()
  })

  it('gives the Snapmint merchant id only when Snapmint is ticked and ready', () => {
    const snap = { ...defaultEmiWidgetSettings, providers: ['snapmint' as const] }
    expect(snapmintMerchantIdOf(snap, allThree)).toBe('2025')
    expect(snapmintMerchantIdOf(defaultEmiWidgetSettings, allThree)).toBeNull()
  })

  it('never puts a secret in the config the browser gets', () => {
    const all = {
      ...defaultEmiWidgetSettings,
      providers: ['razorpay' as const, 'snapmint' as const, 'cashfree' as const],
    }
    const json = JSON.stringify(emiOffersConfig(all, allThree, snapmintTerms))
    expect(json).not.toContain('enc:')
    expect(json).not.toContain('2025')
  })
})

describe('config', () => {
  it('lists only the ticked providers that are ready, in the fixed order', () => {
    const all = {
      ...defaultEmiWidgetSettings,
      providers: ['cashfree' as const, 'snapmint' as const, 'razorpay' as const],
    }
    const payments = { ...allThree, enabled: ['razorpay', 'snapmint'] }
    expect(emiOffersConfig(all, payments)).toMatchObject({
      minPricePaise: 100_000,
      providers: [
        { id: 'razorpay', razorpayKeyId: 'rzp_test_abc123', minPaise: 300_000 },
        { id: 'snapmint', terms: null, minPaise: 150_000 },
      ],
      placements: defaultEmiWidgetSettings.placements,
      display: {
        noCostMonths: [],
        offersText: null,
        securedBy: true,
        showDownPayment: true,
        cardKinds: { credit: true, debit: true },
        laterAtPayment: true,
      },
    })
  })

  it('is null when the store is not ready', () => {
    expect(emiOffersConfig({ ...defaultEmiWidgetSettings, enabled: false }, razorpayWithEmi)).toBe(
      null,
    )
    expect(withSnapmintTerms(null, snapmintTerms)).toBeNull()
  })

  it('fills in Snapmint plans read later', () => {
    const snap = { ...defaultEmiWidgetSettings, providers: ['snapmint' as const] }
    const config = withSnapmintTerms(emiOffersConfig(snap, allThree), snapmintTerms)
    expect(config?.providers).toEqual([{ id: 'snapmint', terms: snapmintTerms, minPaise: 150_000 }])
  })

  it('calls no Snapmint plan No Cost while the shop adds a Snapmint fee at checkout', () => {
    const snap = { ...defaultEmiWidgetSettings, providers: ['snapmint' as const] }
    const noCostOf = (payments: EmiPaymentsView) =>
      emiOfferFor(
        emiOffersConfig(snap, payments, snapmintTerms),
        1_000_000,
      )?.providers[0]?.plans.find((p) => p.months === 3)?.noCost
    expect(noCostOf(allThree)).toBe(true)
    const fee = { type: 'percent', value: 500 }
    expect(noCostOf({ ...allThree, adjustments: { snapmint: fee } })).toBe(false)
    // A discount, or a fee on another way to pay, keeps it No Cost.
    expect(noCostOf({ ...allThree, adjustments: { snapmint: { value: -200 } } })).toBe(true)
    expect(noCostOf({ ...allThree, adjustments: { razorpay: fee } })).toBe(true)
  })
})

describe('offer for a price', () => {
  const config = emiOffersConfig(defaultEmiWidgetSettings, razorpayWithEmi)

  it('is null with no config, and below the minimum price or at zero', () => {
    expect(emiOfferFor(null, 1_200_000)).toBeNull()
    expect(emiOfferFor(config, 99_999)).toBeNull()
    expect(emiOfferFor({ minPricePaise: 0, providers: [{ id: 'cashfree' }] }, 0)).toBeNull()
  })

  it('estimates card EMI over common tenures, rounded up, and keeps the key id', () => {
    const offer = emiOfferFor(config, 1_200_000)
    expect(offer?.monthlyPaise).toBe(100_000)
    expect(offer?.cheapest).toBe('razorpay')
    expect(offer?.providers[0]).toMatchObject({
      id: 'razorpay',
      estimate: true,
      razorpayKeyId: 'rzp_test_abc123',
    })
    expect(offer?.providers[0]?.plans.map((p) => p.months)).toEqual([3, 6, 9, 12])
    expect(offer?.providers[0]?.plans[0]).toEqual({
      months: 3,
      monthlyPaise: 400_000,
      downPaymentPaise: null,
      noCost: null,
      extraPaise: null,
    })
    expect(emiOfferFor(config, 300_001)?.monthlyPaise).toBe(25_001)
  })

  it('leaves out Razorpay below its lowest order amount (₹3,000 by default)', () => {
    expect(emiOfferFor(config, 299_999)).toBeNull()
  })

  it('shows Snapmint as an estimate when its plans could not be read', () => {
    const offer = emiOfferFor(
      { minPricePaise: 0, providers: [{ id: 'snapmint', terms: null }] },
      1_200_000,
    )
    expect(offer?.providers[0]).toMatchObject({ id: 'snapmint', estimate: true })
    // Never 9 or 12 months: Snapmint does not offer them.
    expect(offer?.providers[0]?.plans.map((p) => p.months)).toEqual([3, 6])
    expect(offer?.monthlyPaise).toBe(200_000)
  })

  it('leaves out Snapmint for a price none of its plans takes', () => {
    const offer = emiOfferFor(
      {
        minPricePaise: 0,
        providers: [{ id: 'snapmint', terms: snapmintTerms }, { id: 'cashfree' }],
      },
      15_000,
    )
    expect(offer?.providers.map((p) => p.id)).toEqual(['cashfree'])
    expect(
      emiOfferFor(
        { minPricePaise: 0, providers: [{ id: 'snapmint', terms: snapmintTerms }] },
        15_000,
      ),
    ).toBeNull()
  })
})

describe('cheapest offer across providers', () => {
  it('names the provider with the lowest monthly amount', () => {
    // ₹12,000: Snapmint's real 6-month plan (₹1,505) against Cashfree's 12-month estimate (₹1,000).
    const offer = emiOfferFor(
      {
        minPricePaise: 0,
        providers: [{ id: 'snapmint', terms: snapmintTerms }, { id: 'cashfree' }],
      },
      1_200_000,
    )
    expect(offer?.cheapest).toBe('cashfree')
    expect(offer?.monthlyPaise).toBe(100_000)
    expect(offer?.providers.map((p) => p.id)).toEqual(['snapmint', 'cashfree'])
  })

  it('picks Snapmint when its plan is lower', () => {
    const long = [{ ...snapmintTerms[0], months: 24, instalmentPercent: 3, downPaymentPercent: 28 }]
    const offer = emiOfferFor(
      {
        minPricePaise: 0,
        providers: [
          { id: 'razorpay', razorpayKeyId: null },
          { id: 'snapmint', terms: long as typeof snapmintTerms },
        ],
      },
      1_200_000,
    )
    expect(offer?.cheapest).toBe('snapmint')
    expect(offer?.monthlyPaise).toBe(36_000)
  })

  it('on a tie, a provider’s own terms beat an estimate, then the store’s order', () => {
    const own = providerOfferFor(
      {
        id: 'snapmint',
        terms: [
          { ...snapmintTerms[0], months: 12, instalmentPercent: 100 / 12, downPaymentPercent: 0 },
        ],
      } as never,
      1_200_000,
    )
    const razorpay = providerOfferFor({ id: 'razorpay', razorpayKeyId: null }, 1_200_000)
    const cashfree = providerOfferFor({ id: 'cashfree' }, 1_200_000)
    expect(own?.monthlyPaise).toBe(razorpay?.monthlyPaise)
    expect(cheapestOffer([razorpay, own].filter((o) => o !== null))?.id).toBe('snapmint')
    expect(cheapestOffer([razorpay, cashfree].filter((o) => o !== null))?.id).toBe('razorpay')
    expect(cheapestOffer([])).toBeNull()
  })
})

describe('merchant display settings', () => {
  const bankTerms = [
    {
      code: 'HDFC',
      minAmountPaise: 300_000,
      plans: [3, 6, 9].map((months) => ({ months, ratePct: 15 })),
    },
    { code: 'HDFC_DC', minAmountPaise: 300_000, plans: [{ months: 3, ratePct: 16 }] },
  ]
  const withBanks = (settings: typeof defaultEmiWidgetSettings) =>
    withRazorpayTerms(emiOffersConfig(settings, razorpayWithEmi), bankTerms)

  it('shows real bank interest when no month is No Cost EMI', () => {
    const offer = emiOfferFor(withBanks(defaultEmiWidgetSettings), 2_689_900)
    const hdfc = offer?.providers[0]?.banks?.find((b) => b.code === 'HDFC')
    expect(hdfc?.plans.every((p) => p.noCost === false && (p.extraPaise ?? 0) > 0)).toBe(true)
  })

  it('makes the ticked months No Cost EMI: the price split evenly, ₹0 interest', () => {
    const settings = {
      ...defaultEmiWidgetSettings,
      razorpay: { ...defaultEmiWidgetSettings.razorpay, noCostMonths: [3, 6] as (3 | 6)[] },
    }
    const offer = emiOfferFor(withBanks(settings), 2_689_900)
    const hdfc = offer?.providers[0]?.banks?.find((b) => b.code === 'HDFC')
    expect(hdfc?.plans.map((p) => [p.months, p.noCost, p.monthlyPaise])).toEqual([
      [3, true, 896_634],
      [6, true, 448_317],
      [9, false, hdfc?.plans[2]?.monthlyPaise],
    ])
    expect(hdfc?.plans[0]?.extraPaise).toBeNull()
    expect(hdfc?.monthlyPaise).toBe(hdfc?.plans[2]?.monthlyPaise)
  })

  it('leaves out debit card banks when debit card EMI is off', () => {
    const settings = {
      ...defaultEmiWidgetSettings,
      razorpay: { ...defaultEmiWidgetSettings.razorpay, debit: false },
    }
    const banks = emiOfferFor(withBanks(settings), 2_689_900)?.providers[0]?.banks
    expect(banks?.map((b) => b.code)).toEqual(['HDFC'])
  })

  it('hands the offers line and the footer switch to the widget', () => {
    const on = {
      ...defaultEmiWidgetSettings,
      offersText: '  Save up to ₹1,500 with HDFC card offers ',
      placements: { ...defaultEmiWidgetSettings.placements, offersLine: true, securedBy: false },
    }
    expect(emiDisplayOf(on)).toMatchObject({
      offersText: 'Save up to ₹1,500 with HDFC card offers',
      securedBy: false,
    })
    expect(emiOfferFor(emiOffersConfig(on, razorpayWithEmi), 1_200_000)?.display).toEqual({
      offersText: 'Save up to ₹1,500 with HDFC card offers',
      securedBy: false,
      showDownPayment: true,
      laterAtPayment: true,
    })
    // Text typed but the line switched off, or the line on with no text: nothing.
    expect(
      emiDisplayOf({ ...on, placements: defaultEmiWidgetSettings.placements }).offersText,
    ).toBeNull()
    expect(emiDisplayOf({ ...on, offersText: ' ' }).offersText).toBeNull()
  })
})
