/** SOURCE OF TRUTH: tests for checkout on a market abroad — WHAT: the countries, the EMI switch, the server refusal and the draft reopening on /us / WHY: a US checkout once took a saved Delhi address, said "PIN code" and offered EMI in rupees */
import type { EmiOffersConfig } from '@commerce/plugin-emi/offer'
import { describe, expect, it } from 'vitest'
import {
  abroadStorePath,
  checkoutMarket,
  outsideMarket,
  ownCountriesOf,
  sellsElsewhere,
} from './checkout-market'
import { openFromDraft } from './checkout-opening'
import { payView } from './checkout-preview'

const OFFERED = ['IN', 'AE', 'AU', 'GB', 'SA', 'US']

describe('checkoutMarket', () => {
  it('keeps India as before: every country a zone covers', () => {
    expect(checkoutMarket({ ownCountries: 'IN', marketCountry: 'IN', offered: OFFERED })).toEqual({
      abroad: false,
      countries: OFFERED,
    })
    // A store without markets sends no list: India.
    expect(checkoutMarket({ ownCountries: null, marketCountry: null, offered: OFFERED })).toEqual({
      abroad: false,
      countries: OFFERED,
    })
  })

  it("offers a market abroad only its own countries, never India's form", () => {
    expect(checkoutMarket({ ownCountries: 'US', marketCountry: 'US', offered: OFFERED })).toEqual({
      abroad: true,
      countries: ['US'],
    })
    expect(
      checkoutMarket({ ownCountries: 'AE,SA,QA,KW,BH,OM', marketCountry: 'AE', offered: OFFERED }),
    ).toEqual({ abroad: true, countries: ['AE', 'SA'] })
    // No zone covers the market yet: still its own country, so Shipping says it is not covered.
    expect(
      checkoutMarket({ ownCountries: 'CA', marketCountry: 'CA', offered: ['IN'] }).countries,
    ).toEqual(['CA'])
    // Only the shopper's country header: judged by it.
    expect(checkoutMarket({ ownCountries: '', marketCountry: 'us', offered: OFFERED })).toEqual({
      abroad: true,
      countries: ['US'],
    })
  })

  it('hides the EMI line on a market abroad (the page passes no EMI minimum)', () => {
    const market = checkoutMarket({ ownCountries: 'US', marketCountry: 'US', offered: OFFERED })
    const emiMinPaise = market.abroad ? null : 300_000
    const view = payView(1_000_000, {
      emiMinPaise,
      coveredByCards: false,
      cod: false,
      placeOrder: 'Place order',
    })
    expect(view.emiMonthly).toBeNull()
    const india = payView(1_000_000, {
      emiMinPaise: 300_000,
      coveredByCards: false,
      cod: false,
      placeOrder: 'Place order',
    })
    expect(india.emiMonthly).not.toBeNull()
  })

  it("says the EMI app's own monthly amount, not a guess over 12 months", () => {
    const emiOffers = {
      minPricePaise: 300_000,
      display: 'full',
      providers: [{ id: 'snapmint', terms: null }],
    } as unknown as EmiOffersConfig
    const o = { emiMinPaise: null, coveredByCards: false, cod: false, placeOrder: 'Place order' }
    // ₹12,000 over Snapmint's 6 months is ₹2,000; over 12 months it would be ₹1,000.
    expect(payView(1_200_000, { ...o, emiOffers }).emiMonthly).toBe('₹2,000')
    expect(payView(200_000, { ...o, emiOffers }).emiMonthly).toBeNull()
  })
})

describe('outsideMarket (checkoutAction)', () => {
  it('refuses an Indian address on /us and a country the market does not sell to', () => {
    expect(outsideMarket('US', 'IN')).toBe(true)
    expect(outsideMarket('US', '')).toBe(true)
    expect(outsideMarket('AE,SA,QA', 'GB')).toBe(true)
  })

  it("lets the market's own countries through, and refuses nothing in India", () => {
    expect(outsideMarket('US', 'us')).toBe(false)
    expect(outsideMarket('AE,SA,QA', 'SA')).toBe(false)
    expect(outsideMarket('IN', 'US')).toBe(false)
    expect(outsideMarket(null, 'IN')).toBe(false)
  })
})

/** Waimers: India (primary), International at /us, UK and UAE & Gulf disabled. */
const market = (
  countries: string[],
  extra: Partial<{
    isPrimary: boolean
    enabled: boolean
    subfolder: string | null
    hostname: string | null
  }> = {},
) => ({ isPrimary: false, enabled: true, subfolder: null, hostname: null, countries, ...extra })
const INDIA = market(['IN'], { isPrimary: true })
const UK = market(['GB'], { subfolder: 'uk', enabled: false })
const WAIMERS = [
  INDIA,
  market(['US'], { subfolder: 'us' }),
  UK,
  market(['AE', 'SA', 'QA'], { subfolder: 'ae', enabled: false }),
]

describe('India checkout with markets abroad', () => {
  it('knows when other markets sell abroad, enabled or not', () => {
    expect(sellsElsewhere(WAIMERS, 'IN')).toBe(true)
    expect(sellsElsewhere([INDIA, UK], 'IN')).toBe(true)
    // No market rows, or only India's: nothing elsewhere.
    expect(sellsElsewhere([], 'IN')).toBe(false)
    expect(sellsElsewhere([INDIA], 'IN')).toBe(false)
    expect(sellsElsewhere(WAIMERS, null)).toBe(false)
  })

  it('offers India only once markets abroad exist; a store without them keeps every zone', () => {
    expect(
      checkoutMarket({
        ownCountries: 'IN',
        marketCountry: 'IN',
        offered: OFFERED,
        sellsElsewhere: true,
      }),
    ).toEqual({ abroad: false, countries: ['IN'] })
    expect(
      checkoutMarket({
        ownCountries: 'IN',
        marketCountry: 'IN',
        offered: OFFERED,
        sellsElsewhere: false,
      }).countries,
    ).toEqual(OFFERED)
    // The market abroad is untouched by it.
    expect(
      checkoutMarket({
        ownCountries: 'US',
        marketCountry: 'US',
        offered: OFFERED,
        sellsElsewhere: true,
      }),
    ).toEqual({ abroad: true, countries: ['US'] })
  })

  it('refuses an address abroad on India checkout only when markets sell abroad', () => {
    expect(outsideMarket('IN', 'US', true)).toBe(true)
    expect(outsideMarket('IN', 'DE', true)).toBe(true)
    expect(outsideMarket('IN', 'IN', true)).toBe(false)
    expect(outsideMarket('IN', 'US', false)).toBe(false)
    expect(outsideMarket(null, 'US', true)).toBe(false)
    // The market abroad as before.
    expect(outsideMarket('US', 'IN', true)).toBe(true)
    expect(outsideMarket('US', 'US', true)).toBe(false)
  })

  it("links the shopper's own country store when enabled, else the enabled store abroad", () => {
    expect(abroadStorePath(WAIMERS, 'IN', 'US')).toBe('/us/checkout')
    // UK is disabled; Germany has no market: both go to /us.
    expect(abroadStorePath(WAIMERS, 'IN', 'GB')).toBe('/us/checkout')
    expect(abroadStorePath(WAIMERS, 'IN', 'DE')).toBe('/us/checkout')
    expect(abroadStorePath(WAIMERS, 'IN', null)).toBe('/us/checkout')
    const ukOn = WAIMERS.map((m) => (m.subfolder === 'uk' ? { ...m, enabled: true } : m))
    expect(abroadStorePath(ukOn, 'IN', 'gb')).toBe('/uk/checkout')
  })

  it('shows no link when no market abroad is enabled, or it lives on its own domain', () => {
    const off = WAIMERS.map((m) => (m.isPrimary ? m : { ...m, enabled: false }))
    expect(abroadStorePath(off, 'IN', 'US')).toBeNull()
    expect(
      abroadStorePath([INDIA, market(['US'], { hostname: 'us.example.com' })], 'IN', 'US'),
    ).toBeNull()
    // Never from a market abroad's own checkout.
    expect(abroadStorePath(WAIMERS, 'US', 'GB')).toBeNull()
  })
})

describe('openFromDraft on another market', () => {
  const delhi = {
    name: 'Asha',
    email: 'asha@example.com',
    phone: '9876543210',
    line1: '12 Janpath',
    line2: '',
    city: 'New Delhi',
    stateCode: 'DL',
    pincode: '110001',
    countryCode: 'IN',
    gstin: '',
    businessName: '',
    note: '',
    label: '',
    payment: 'razorpay',
  }

  it('starts the address over in the market country, phone with its +91', () => {
    const opened = openFromDraft(delhi, delhi, { countryCode: 'US', payments: ['razorpay'] })
    expect(opened).toMatchObject({
      countryCode: 'US',
      line1: '',
      city: '',
      stateCode: '',
      pincode: '',
      phone: '+919876543210',
      name: 'Asha',
    })
  })

  it('keeps a draft in the same country as it was', () => {
    const opened = openFromDraft(delhi, delhi, { countryCode: 'IN', payments: ['razorpay'] })
    expect(opened).toMatchObject({ pincode: '110001', line1: '12 Janpath', phone: '9876543210' })
  })
})

describe('ownCountriesOf (no market header: the branded checkout host)', () => {
  const route = (id: string, isPrimary: boolean, countries: string[]) => ({
    id,
    isPrimary,
    enabled: true,
    subfolder: isPrimary ? null : id,
    hostname: null,
    countries,
  })
  const markets = [route('in', true, ['IN']), route('gb', false, ['GB'])]

  it("reads the request's market, else the primary one, so the check never fails open", () => {
    expect(ownCountriesOf(markets, 'gb')).toBe('GB')
    expect(ownCountriesOf(markets, null)).toBe('IN')
    expect(ownCountriesOf(markets, 'gone')).toBe('IN')
    // India's checkout with a UK market: a UK address is refused, as placeOrder refuses it.
    const own = ownCountriesOf(markets, null)
    expect(outsideMarket(own, 'GB', sellsElsewhere(markets, own))).toBe(true)
    expect(outsideMarket(own, 'IN', sellsElsewhere(markets, own))).toBe(false)
  })

  it('keeps a store without markets, or with India only, as before', () => {
    expect(ownCountriesOf([], null)).toBe('')
    expect(outsideMarket(ownCountriesOf([], null), 'GB')).toBe(false)
    expect(ownCountriesOf([route('in', true, [])], null)).toBe('IN')
    const solo = [route('in', true, ['IN'])]
    const own = ownCountriesOf(solo, null)
    expect(outsideMarket(own, 'GB', sellsElsewhere(solo, own))).toBe(false)
  })
})
