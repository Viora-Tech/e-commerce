/** SOURCE OF TRUTH: tests for checkout on a market abroad — WHAT: the countries, the EMI switch, the server refusal and the draft reopening on /us / WHY: a US checkout once took a saved Delhi address, said "PIN code" and offered EMI in rupees */
import { describe, expect, it } from 'vitest'
import { checkoutMarket, outsideMarket } from './checkout-market'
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
