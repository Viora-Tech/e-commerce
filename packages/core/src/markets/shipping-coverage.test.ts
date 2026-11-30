/** SOURCE OF TRUTH: market shipping coverage tests — WHAT: which countries a zone with a rate covers, Rest of world, rate-less zones, the international courier / WHY: an uncovered country can't check out */
import { describe, expect, it } from 'vitest'
import {
  type CoverageZone,
  internationalCouriers,
  marketShippingCoverage,
} from './shipping-coverage'

const zone = (name: string, countryCodes: string[], rateCount = 1): CoverageZone => ({
  name,
  countryCodes,
  rateCount,
})

const shipglobal = { id: 'shipglobal', label: 'ShipGlobal', international: true }
const delhivery = { id: 'delhivery', label: 'Delhivery', international: false }

describe('marketShippingCoverage', () => {
  it('splits a market into countries a priced zone covers and the rest', () => {
    const [us] = marketShippingCoverage(
      [{ id: 'm1', countries: ['US', 'CA', 'GB'] }],
      [zone('North America', ['US', 'CA']), zone('India', ['IN'])],
      [],
    )
    expect(us).toEqual({
      marketId: 'm1',
      covered: ['CA', 'US'],
      uncovered: ['GB'],
      zoneNames: ['North America'],
      courier: null,
    })
  })

  it('counts nothing for a zone without rates: checkout has no price to charge', () => {
    const [us] = marketShippingCoverage(
      [{ id: 'm1', countries: ['US'] }],
      [zone('United States', ['US'], 0)],
      [],
    )
    expect(us?.uncovered).toEqual(['US'])
    expect(us?.zoneNames).toEqual([])
  })

  it('takes Rest of world as every country, and a zone naming none as India', () => {
    const [world, india] = marketShippingCoverage(
      [
        { id: 'w', countries: ['AE', 'SG'] },
        { id: 'i', countries: ['IN'] },
      ],
      [zone('Old zone', []), zone('Everywhere else', ['*'])],
      [],
    )
    expect(world?.covered).toEqual(['AE', 'SG'])
    expect(world?.zoneNames).toEqual(['Everywhere else'])
    expect(india?.zoneNames).toEqual(['Old zone', 'Everywhere else'])
  })

  it('names the first connected courier that ships abroad, and only such a courier', () => {
    const markets = [{ id: 'm1', countries: ['US'] }]
    expect(marketShippingCoverage(markets, [], [delhivery])[0]?.courier).toBeNull()
    expect(marketShippingCoverage(markets, [], [delhivery, shipglobal])[0]?.courier).toEqual({
      id: 'shipglobal',
      label: 'ShipGlobal',
    })
  })

  it('lists zone names once, in zone order, and each country once', () => {
    const [m] = marketShippingCoverage(
      [{ id: 'm1', countries: ['US', 'US', 'CA'] }],
      [zone('B', ['US']), zone('A', ['CA', 'US']), zone('B', ['CA'])],
      [],
    )
    expect(m?.covered).toEqual(['CA', 'US'])
    expect(m?.zoneNames).toEqual(['B', 'A'])
  })
})

describe('internationalCouriers', () => {
  const registry = new Map([
    ['shipglobal', { label: 'ShipGlobal', capabilities: ['rates', 'international'] as const }],
    ['delhivery', { label: 'Delhivery', capabilities: ['rates'] as const }],
  ])

  it('reads ships-abroad from the courier factory, in the enabled order, skipping unknown ids', () => {
    expect(internationalCouriers(registry, ['delhivery', 'gone', 'shipglobal'])).toEqual([
      delhivery,
      shipglobal,
    ])
  })
})
