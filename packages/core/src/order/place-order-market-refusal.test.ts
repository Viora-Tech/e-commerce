/** SOURCE OF TRUTH: tests for `marketRefusal` — WHAT: which shipping countries a checkout's market refuses (no database) / WHY: order #2575 shipped to the UK from India's rupee checkout; placeOrder now refuses that */
import { describe, expect, it } from 'vitest'
import { type MarketCountries, marketRefusal } from './place-order-market'

const india: MarketCountries = { id: 'm-in', isPrimary: true, countries: ['IN'] }
const uk: MarketCountries = { id: 'm-gb', isPrimary: false, countries: ['GB'] }
const gulf: MarketCountries = { id: 'm-ae', isPrimary: false, countries: ['AE', 'SA'] }
const both = [india, uk, gulf]

describe('marketRefusal', () => {
  it('lets each market ship to its own countries', () => {
    expect(marketRefusal(both, 'm-in', 'IN')).toBeNull()
    expect(marketRefusal(both, null, 'IN')).toBeNull()
    expect(marketRefusal(both, 'm-gb', 'GB')).toBeNull()
    expect(marketRefusal(both, 'm-ae', 'sa')).toBeNull()
  })

  it("refuses India's rupee checkout to the UK once a UK market sells there", () => {
    expect(marketRefusal(both, 'm-in', 'GB')).toEqual({ countryCode: 'GB', homeMarket: true })
    // No market on the request (branded checkout host): the primary market, so refused too.
    expect(marketRefusal(both, null, 'GB')).toEqual({ countryCode: 'GB', homeMarket: true })
    // A market id the store no longer has prices in the primary market as well.
    expect(marketRefusal(both, 'gone', 'GB')).toEqual({ countryCode: 'GB', homeMarket: true })
  })

  it('refuses the UK market to India and to a country of another market', () => {
    expect(marketRefusal(both, 'm-gb', 'IN')).toEqual({ countryCode: 'IN', homeMarket: false })
    expect(marketRefusal(both, 'm-gb', 'AE')).toEqual({ countryCode: 'AE', homeMarket: false })
    // A missing or bad country reads as India (the checkout's default).
    expect(marketRefusal(both, 'm-gb', '')).toEqual({ countryCode: 'IN', homeMarket: false })
  })

  it('leaves a single-market store and a store without markets alone', () => {
    expect(marketRefusal([india], 'm-in', 'GB')).toBeNull()
    expect(marketRefusal([india], null, 'US')).toBeNull()
    expect(marketRefusal([], null, 'GB')).toBeNull()
    // A primary market saved without countries is India's.
    expect(marketRefusal([{ ...india, countries: [] }], null, 'GB')).toBeNull()
    expect(marketRefusal([{ ...india, countries: [] }, uk], null, 'GB')).toEqual({
      countryCode: 'GB',
      homeMarket: true,
    })
  })
})
