import type { StoreTx } from '@commerce/db'
import type { RateOption } from '@commerce/shipping'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COURIER_FAILURE_TTL_MS,
  type CourierQuoter,
  clearCourierQuoteCache,
  courierQuote,
  courierRateId,
  expandCourierRate,
  priceCourierRates,
  withCourierPick,
} from './courier-calculated'
import { primaryRateId, quoteProfiles, type ShippingProfileInput } from './profiles'
import { quoteShipping, type ShippingZoneInput, type ShippingZoneRateInput } from './rates'

const tx = {} as StoreTx
const RATE_ID = '11111111-1111-4111-8111-111111111111'

const option = (serviceId: string, pricePaise: number, days: [number, number]): RateOption => ({
  serviceId,
  serviceLabel: serviceId,
  carrier: null,
  pricePaise,
  minTransitDays: days[0],
  maxTransitDays: days[1],
  codAvailable: false,
  charges: [],
  chargeableWeightGrams: null,
})

const courierRate: ShippingZoneRateInput = {
  id: RATE_ID,
  name: 'ShipGlobal',
  condition: 'none',
  minValue: null,
  maxValue: null,
  pricePaise: 0,
  freeAbovePaise: null,
  codSurchargePaise: null,
  minTransitDays: null,
  maxTransitDays: null,
  position: 0,
  courierAppId: 'shipglobal',
  handlingFeePaise: 5000,
}

const usZone: ShippingZoneInput = {
  id: 'zone-us',
  name: 'United States',
  countryCodes: ['US'],
  stateCodes: [],
  pincodeRules: [],
  position: 0,
  rates: [courierRate],
}

const general = (zones: ShippingZoneInput[]): ShippingProfileInput[] => [
  { id: 'general', name: 'General', isDefault: true, position: 0, zones },
]

const usAddress = { stateCode: 'NY', pincode: '10001', countryCode: 'US' }
const part = (weightGrams: number) => [
  { profileId: 'general', measure: { valuePaise: 250_000, weightGrams } },
]

afterEach(() => clearCourierQuoteCache())

describe('courier-calculated rates', () => {
  it('an unpriced courier rate is never offered, so never ₹0', () => {
    expect(quoteShipping([usZone], usAddress, { valuePaise: 1, weightGrams: 500 })).toEqual({
      kind: 'no_rates',
    })
  })

  it('expands into one rate per service with the handling fee added', () => {
    const rates = expandCourierRate(courierRate, [
      option('ShipGlobal Direct', 120_000, [7, 10]),
      option('UPS', 300_000, [3, 5]),
    ])
    expect(rates.map((r) => [r.id, r.name, r.pricePaise, r.minTransitDays])).toEqual([
      [courierRateId(RATE_ID, 'ShipGlobal Direct'), 'ShipGlobal Direct', 125_000, 7],
      [courierRateId(RATE_ID, 'UPS'), 'UPS', 305_000, 3],
    ])
    expect(rates[0]?.courier).toEqual({
      appId: 'shipglobal',
      serviceId: 'ShipGlobal Direct',
      serviceLabel: 'ShipGlobal Direct',
      carrier: null,
      courierCostPaise: 120_000,
      handlingFeePaise: 5000,
    })
    // The order row keeps the rate's own uuid.
    expect(primaryRateId(rates[0]?.id ?? '')).toBe(RATE_ID)
  })

  it('prices a zone abroad from the courier, cheapest first, with its pick', async () => {
    const quoter = vi.fn<CourierQuoter>(async () => [
      option('UPS', 300_000, [3, 5]),
      option('ShipGlobal Direct', 120_000, [7, 10]),
    ])
    const { profiles, failed } = await priceCourierRates(
      tx,
      general([usZone]),
      part(800),
      usAddress,
      { storeId: 's1', quoter },
    )
    expect(failed).toBe(false)
    expect(quoter).toHaveBeenCalledWith(tx, {
      appId: 'shipglobal',
      countryCode: 'US',
      postcode: '10001',
      weightGrams: 800,
      valuePaise: 250_000,
    })
    const quote = quoteProfiles(profiles, part(800), usAddress)
    expect(quote.kind).toBe('rates')
    if (quote.kind !== 'rates') return
    expect(quote.options.map((o) => [o.name, o.pricePaise])).toEqual([
      ['ShipGlobal Direct', 125_000],
      ['UPS', 305_000],
    ])
    expect(quote.options[0]?.courier?.serviceId).toBe('ShipGlobal Direct')
  })

  it('a courier that fails or times out leaves no price and says so', async () => {
    const quoter: CourierQuoter = async () => {
      throw new Error('down')
    }
    const { profiles, failed } = await priceCourierRates(
      tx,
      general([usZone]),
      part(800),
      usAddress,
      { storeId: 's1', quoter },
    )
    expect(failed).toBe(true)
    expect(quoteProfiles(profiles, part(800), usAddress).kind).toBe('no_rates')
  })

  it('a cart with no weight is not quoted', async () => {
    const quoter = vi.fn<CourierQuoter>(async () => [option('UPS', 300_000, [3, 5])])
    const { failed } = await priceCourierRates(tx, general([usZone]), part(0), usAddress, {
      storeId: 's1',
      quoter,
    })
    expect(quoter).not.toHaveBeenCalled()
    expect(failed).toBe(true)
  })

  it('never asks a courier for an address in India', async () => {
    const quoter = vi.fn<CourierQuoter>(async () => [])
    const india = { ...usZone, countryCodes: ['IN'] }
    await priceCourierRates(
      tx,
      general([india]),
      part(800),
      { stateCode: 'KA', pincode: '560001' },
      {
        storeId: 's1',
        quoter,
      },
    )
    expect(quoter).not.toHaveBeenCalled()
  })

  it('reuses a recent answer and retries a failure only after a short pause', async () => {
    const q = {
      appId: 'shipglobal',
      countryCode: 'US',
      postcode: '10001',
      weightGrams: 800,
      valuePaise: 1,
    }
    const ok = vi.fn<CourierQuoter>(async () => [option('UPS', 300_000, [3, 5])])
    await courierQuote(tx, { storeId: 's1', quoter: ok }, q, 1_000)
    await courierQuote(tx, { storeId: 's1', quoter: ok }, q, 2_000)
    expect(ok).toHaveBeenCalledTimes(1)

    const bad = vi.fn<CourierQuoter>(async () => [])
    const other = { ...q, postcode: '94105' }
    expect(await courierQuote(tx, { storeId: 's1', quoter: bad }, other, 1_000)).toBeNull()
    await courierQuote(
      tx,
      { storeId: 's1', quoter: bad },
      other,
      1_000 + COURIER_FAILURE_TTL_MS - 1,
    )
    expect(bad).toHaveBeenCalledTimes(1)
    await courierQuote(tx, { storeId: 's1', quoter: bad }, other, 1_000 + COURIER_FAILURE_TTL_MS)
    expect(bad).toHaveBeenCalledTimes(2)
  })

  it('booking takes the shopper’s service only with the same courier and none picked', () => {
    const shipping = {
      courier: {
        appId: 'shipglobal',
        serviceId: 'ShipGlobal Direct',
        serviceLabel: 'ShipGlobal Direct',
        carrier: null,
        courierCostPaise: 1,
        handlingFeePaise: 0,
      },
    }
    expect(
      withCourierPick<{ serviceId?: string | undefined }>({}, shipping, 'shipglobal').serviceId,
    ).toBe('ShipGlobal Direct')
    expect(withCourierPick({ serviceId: 'UPS' }, shipping, 'shipglobal').serviceId).toBe('UPS')
    expect(
      withCourierPick<{ serviceId?: string | undefined }>({}, shipping, 'fedex').serviceId,
    ).toBeUndefined()
  })
})
