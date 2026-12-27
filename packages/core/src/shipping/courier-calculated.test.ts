/** SOURCE OF TRUTH: courier-calculated rates tests — WHAT: a courier's live quote as a shipping rate, its cache and its failures / WHY: a slow or failing courier must not break checkout */
import type { StoreTx } from '@commerce/db'
import type { RateOption } from '@commerce/shipping'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COURIER_FAILURE_TTL_MS,
  type CourierQuoter,
  clearCourierQuoteCache,
  courierParcelFor,
  courierQuote,
  courierRateId,
  expandCourierRate,
  priceCourierRates,
  shareCourierQuotes,
  withCourierPick,
} from './courier-calculated'
import { cartParcel } from './parcel'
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

afterEach(() => {
  clearCourierQuoteCache()
  shareCourierQuotes(null)
})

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

  it('shares a quote through Redis, so another server charges the same price', async () => {
    const store = new Map<string, { value: string; px: number }>()
    shareCourierQuotes({
      get: async (k) => store.get(k)?.value ?? null,
      set: async (k, value, _px, ms) => {
        store.set(k, { value, px: ms })
      },
    })
    const q = { appId: 'shipglobal', countryCode: 'US', postcode: '10 001', weightGrams: 800, valuePaise: 1 }
    const first = vi.fn<CourierQuoter>(async () => [option('UPS', 300_000, [3, 5])])
    await courierQuote(tx, { storeId: 's1', quoter: first }, q, 1_000)
    expect(store.get('courierquote:s1|shipglobal|US|10001|800|1|')?.px).toBe(15 * 60_000)
    clearCourierQuoteCache() // a different process: its own memory is empty
    const second = vi.fn<CourierQuoter>(async () => [option('UPS', 999_000, [3, 5])])
    const got = await courierQuote(tx, { storeId: 's1', quoter: second }, q, 2_000)
    expect(second).not.toHaveBeenCalled()
    expect(got?.[0]?.pricePaise).toBe(300_000)
  })

  it('keeps quoting from its own memory when Redis is down', async () => {
    shareCourierQuotes({
      get: async () => {
        throw new Error('down')
      },
      set: async () => {
        throw new Error('down')
      },
    })
    const q = { appId: 'shipglobal', countryCode: 'US', postcode: '10001', weightGrams: 800, valuePaise: 1 }
    const ok = vi.fn<CourierQuoter>(async () => [option('UPS', 300_000, [3, 5])])
    expect((await courierQuote(tx, { storeId: 's1', quoter: ok }, q, 1_000))?.length).toBe(1)
    await courierQuote(tx, { storeId: 's1', quoter: ok }, q, 2_000)
    expect(ok).toHaveBeenCalledTimes(1)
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

  it('an empty name from the booking still takes the pick’s, so a refusal names the courier', () => {
    const shipping = {
      courier: {
        appId: 'rapidshyp',
        serviceId: '8001',
        serviceLabel: 'Amazon Shipping Surface',
        carrier: null,
        courierCostPaise: 5041,
        handlingFeePaise: 0,
      },
    }
    expect(withCourierPick({ serviceLabel: ' ' }, shipping, 'rapidshyp').serviceLabel).toBe(
      'Amazon Shipping Surface',
    )
  })
})

describe('courier quotes on the billed weight (#2575)', () => {
  const glasspadBox = {
    id: 'box-glasspad',
    isDefault: false,
    lengthCm: 64,
    widthCm: 64,
    heightCm: 8,
    weightGrams: 0,
  }
  const mouseBox = {
    id: 'box-mouse',
    isDefault: true,
    lengthCm: 20,
    widthCm: 15,
    heightCm: 10,
    weightGrams: 100,
  }
  const boxes = [glasspadBox, mouseBox]
  const line = (grams: number | null, boxPresetId: string | null, quantity = 1) => ({
    quantity,
    variantWeightGrams: grams,
    boxPresetId,
    packageLengthCm: null,
    packageWidthCm: null,
    packageHeightCm: null,
  })
  const ukAddress = { stateCode: null, pincode: 'SW1A 1AA', countryCode: 'GB' }
  const ukZone = { ...usZone, countryCodes: ['GB'] }

  async function quotedWeight(partGrams: number, parcel: ReturnType<typeof cartParcel> | null) {
    clearCourierQuoteCache()
    const quoter = vi.fn<CourierQuoter>(async () => [option('Premium', 404_000, [4, 6])])
    await priceCourierRates(
      tx,
      general([ukZone]),
      part(partGrams),
      ukAddress,
      { storeId: 's1', quoter },
      parcel ? new Map([['general', parcel]]) : undefined,
    )
    return quoter.mock.calls[0]?.[1]
  }

  it('a 4.5 kg glasspad in its 64×64×8 cm box is quoted on 6,554 g with the box', async () => {
    const parcel = cartParcel([line(4500, 'box-glasspad')], boxes)
    expect(parcel.billedGrams).toBe(6554)
    const q = await quotedWeight(4500, parcel)
    expect(q?.weightGrams).toBe(6554)
    expect(q?.dimensionsCm).toEqual({ lengthCm: 64, widthCm: 64, heightCm: 8 })
  })

  it('a small heavy item is quoted on its actual weight plus packing', async () => {
    // 20×15×10 cm = 600 g volumetric; 900 g mouse + 100 g packing = 1,000 g.
    const parcel = cartParcel([line(900, 'box-mouse')], boxes)
    const q = await quotedWeight(900, parcel)
    expect(q?.weightGrams).toBe(1000)
  })

  it('no box known: the actual weight, as before', async () => {
    const parcel = cartParcel([line(4500, null)], [])
    expect(parcel.dimensionsCm).toBeNull()
    expect((await quotedWeight(4500, parcel))?.weightGrams).toBe(4500)
    const q = await quotedWeight(4500, null)
    expect(q?.weightGrams).toBe(4500)
    expect(q && 'dimensionsCm' in q).toBe(false)
  })

  it('a mixed cart ships in the biggest box and is billed on it', async () => {
    // Glasspad + mouse: the mouse goes inside the glasspad box (#2461).
    const parcel = cartParcel([line(4500, 'box-glasspad'), line(900, 'box-mouse')], boxes)
    expect(parcel.dimensionsCm).toEqual({ lengthCm: 64, widthCm: 64, heightCm: 8 })
    expect((await quotedWeight(5400, parcel))?.weightGrams).toBe(6554)
    // Heavy enough that actual wins: 3 × 2.5 kg pads = 7.5 kg > 6,554 g.
    const heavy = cartParcel([line(2500, 'box-glasspad', 3)], boxes)
    expect((await quotedWeight(7500, heavy))?.weightGrams).toBe(7500)
  })

  it('never quotes below the products’ own weight (a line with no weight guesses 500 g)', () => {
    const parcel = cartParcel([line(4500, null), line(null, null)], [])
    expect(courierParcelFor(4500, parcel).weightGrams).toBe(4500)
  })
})
