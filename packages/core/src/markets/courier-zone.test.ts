/** SOURCE OF TRUTH: courier zone plan tests — WHAT: the shipping zone made for a market's uncovered countries / WHY: a market without a zone cannot check out */
import { describe, expect, it } from 'vitest'
import { planCourierZone } from './courier-zone'

const usa = { name: 'United States', enabled: true, isPrimary: false }

describe('planCourierZone', () => {
  it('creates a zone named after the market for its uncovered countries', () => {
    expect(
      planCourierZone({
        market: usa,
        uncovered: ['US', 'CA'],
        courierAppId: 'shipglobal',
        zones: [],
      }),
    ).toEqual({
      kind: 'create',
      name: 'United States',
      countryCodes: ['CA', 'US'],
      courierAppId: 'shipglobal',
    })
  })

  it('writes nothing without a courier that ships abroad', () => {
    expect(
      planCourierZone({ market: usa, uncovered: ['US'], courierAppId: null, zones: [] }),
    ).toEqual({
      kind: 'nothing',
    })
  })

  it('writes nothing for a market that is off, the primary market, or India', () => {
    const base = { uncovered: ['US'], courierAppId: 'shipglobal', zones: [] }
    expect(planCourierZone({ ...base, market: { ...usa, enabled: false } }).kind).toBe('nothing')
    expect(planCourierZone({ ...base, market: { ...usa, isPrimary: true } }).kind).toBe('nothing')
    expect(planCourierZone({ ...base, market: usa, uncovered: ['IN'] }).kind).toBe('nothing')
  })

  it('adds new countries to the market’s own courier zone, keeping its others', () => {
    expect(
      planCourierZone({
        market: usa,
        uncovered: ['MX'],
        courierAppId: 'shipglobal',
        zones: [
          { id: 'z1', name: 'United States', countryCodes: ['US'], courierAppIds: ['shipglobal'] },
        ],
      }),
    ).toEqual({ kind: 'add', zoneId: 'z1', countryCodes: ['US', 'MX'], added: ['MX'] })
  })

  it('never reuses a same-named zone the merchant prices themselves', () => {
    expect(
      planCourierZone({
        market: usa,
        uncovered: ['MX'],
        courierAppId: 'shipglobal',
        zones: [{ id: 'z1', name: 'United States', countryCodes: ['US'], courierAppIds: [] }],
      }).kind,
    ).toBe('create')
  })
})
