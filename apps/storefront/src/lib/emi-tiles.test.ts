import { tileEmiLine } from '@commerce/blocks'
import { cardShowsEmi } from '@commerce/blocks/imported-defaults'
import {
  defaultEmiWidgetSettings,
  type EmiOffersConfig,
  type EmiPaymentsView,
  emiOffersConfig,
} from '@commerce/plugin-emi/offer'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { describe, expect, it } from 'vitest'
import { emiConfigWhere, tileEmiConfig } from './emi-tiles'

/** Snapmint connected and ticked in the EMI & pay later app, as on the local store. */
const snapmintReady: EmiPaymentsView = {
  enabled: ['snapmint', 'cod'],
  providers: { snapmint: { merchantId: '2025' } },
}
/** The app's "from ₹X/month on product tiles" switch on (off by default). */
const snapmintOn = {
  ...defaultEmiWidgetSettings,
  providers: ['snapmint' as const],
  placements: { ...defaultEmiWidgetSettings.placements, tiles: true },
  // Snapmint's own lowest order amount out of the way: these tests are about the app minimum.
  snapmint: { ...defaultEmiWidgetSettings.snapmint, minOrderPaise: 0 },
}
/** Snapmint's no-cost 3-month plan: a quarter now, a quarter a month. */
const snapmintTerms = [
  { months: 3, downPaymentPercent: 25, instalmentPercent: 25, minRupees: 199, maxRupees: 100_000 },
]

const config = emiOffersConfig(snapmintOn, snapmintReady) as EmiOffersConfig
const withTerms: EmiOffersConfig = {
  ...config,
  providers: [{ id: 'snapmint', terms: snapmintTerms }],
}

/** The line a tile shows for `pricePaise` under `c`, as `ProductCardEmi` works it out. */
const lineFor = (c: EmiOffersConfig | null, pricePaise: number) =>
  tileEmiLine(c ? emiOfferFor(c, pricePaise) : null)

describe('when product tiles show the EMI line', () => {
  it('shows with the app ready, in India, with the theme switch on', () => {
    expect(tileEmiConfig({ config, abroad: false, showOnCards: true })).toBe(config)
  })

  it('hides when the app is off, not installed or has no ready provider', () => {
    const off = emiOffersConfig({ ...snapmintOn, enabled: false }, snapmintReady)
    expect(off).toBeNull()
    expect(tileEmiConfig({ config: off, abroad: false, showOnCards: true })).toBeNull()
    const notReady = emiOffersConfig(snapmintOn, { enabled: ['cod'] })
    expect(tileEmiConfig({ config: notReady, abroad: false, showOnCards: true })).toBeNull()
  })

  it('hides for a shopper abroad', () => {
    expect(tileEmiConfig({ config, abroad: true, showOnCards: true })).toBeNull()
  })

  it('hides when the theme setting is off', () => {
    expect(tileEmiConfig({ config, abroad: false, showOnCards: false })).toBeNull()
  })

  it('hides below the app minimum price, shows at it', () => {
    expect(lineFor(config, config.minPricePaise - 100)).toBeNull()
    expect(lineFor(config, config.minPricePaise)).not.toBeNull()
  })
})

describe('the theme switch default', () => {
  it('is on for our own themes and off for an imported one until turned on', () => {
    expect(cardShowsEmi(undefined, false)).toBe(true)
    expect(cardShowsEmi(undefined, true)).toBe(false)
    expect(cardShowsEmi(true, true)).toBe(true)
    expect(cardShowsEmi(false, false)).toBe(false)
  })
})

describe('the amount on the tile', () => {
  it('is an estimate ("from") without the provider terms, in whole rupees', () => {
    // ₹2,699 over 6 months, Snapmint's longest, is ₹449.83: shown as ₹450.
    expect(lineFor(config, 269_900)).toEqual({ monthly: '₹450', estimate: true })
  })

  it('names the provider plan when its terms are known', () => {
    // A quarter of ₹2,699 is ₹674.75: shown as ₹675, not an estimate.
    expect(lineFor(withTerms, 269_900)).toEqual({ monthly: '₹675', estimate: false })
  })

  it('groups large amounts the Indian way', () => {
    // ₹15,00,000 over 6 months.
    expect(lineFor(config, 150_000_000)).toEqual({ monthly: '₹2,50,000', estimate: true })
  })
})

describe('where the app shows the offer', () => {
  const shown = emiOffersConfig(
    { ...defaultEmiWidgetSettings, providers: ['snapmint' as const] },
    snapmintReady,
  ) as EmiOffersConfig

  it('product page, cart and checkout on, product tiles off by default', () => {
    expect(emiConfigWhere(shown, 'productPage')).toBe(shown)
    expect(emiConfigWhere(shown, 'cart')).toBe(shown)
    expect(emiConfigWhere(shown, 'checkout')).toBe(shown)
    expect(emiConfigWhere(shown, 'tiles')).toBeNull()
    expect(tileEmiConfig({ config: shown, abroad: false, showOnCards: true })).toBeNull()
  })

  it('follows each switch, and a config without placements keeps the defaults', () => {
    const noCart = { ...shown, placements: { ...shown.placements!, cart: false } }
    expect(emiConfigWhere(noCart, 'cart')).toBeNull()
    expect(emiConfigWhere(noCart, 'checkout')).toBe(noCart)
    const old = { minPricePaise: 0, providers: shown.providers }
    expect(emiConfigWhere(old, 'cart')).toBe(old)
    expect(emiConfigWhere(old, 'tiles')).toBeNull()
    expect(emiConfigWhere(null, 'cart')).toBeNull()
  })

  it('the cart line: or ₹X/month for the cart total, nothing under the minimum', () => {
    const cart = emiConfigWhere(shown, 'cart')
    const line = tileEmiLine(cart ? emiOfferFor(cart, 300_000) : null)
    expect(line).toEqual({ monthly: '₹500', estimate: true })
    expect(cart ? emiOfferFor(cart, 99_000) : null).toBeNull()
  })
})
