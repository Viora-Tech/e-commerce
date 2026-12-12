/** SOURCE OF TRUTH: parcel cost tests — WHAT: packing and delivery estimates per parcel / WHY: guards the floor profit */
import { describe, expect, it } from 'vitest'
import {
  buildDeliveryRates,
  DEFAULT_DELIVERY_PAISE,
  estimateDelivery,
  estimateDeliveryAbroad,
  insuranceBeforeGst,
  isAbroadCountry,
  type ParcelFacts,
  type ParcelOrderContext,
  type ParcelShipment,
  parcelCost,
} from './profit-estimates'

const rates = buildDeliveryRates([
  { provider: 'delhivery', stateCode: 'HR', chargePaise: 6_000 },
  { provider: 'delhivery', stateCode: 'HR', chargePaise: 8_500 },
  { provider: 'shiprocket', stateCode: 'HR', chargePaise: 9_000 },
  { provider: 'delhivery', stateCode: 'MH', chargePaise: 7_000 },
  { provider: 'delhivery', stateCode: null, chargePaise: 99_000 },
])

const ctx = (over: Partial<ParcelOrderContext> = {}): ParcelOrderContext => ({
  orderCancelled: false,
  shipsToAddress: true,
  stateCode: 'HR',
  defaultCourier: 'delhivery',
  rates,
  defaultDeliveryPaise: DEFAULT_DELIVERY_PAISE,
  ...over,
})

const parcel = (over: Partial<ParcelFacts> = {}): ParcelFacts => ({
  shippable: true,
  cancelled: false,
  boxCostPaise: 800,
  shipments: [],
  ...over,
})

const booked = (over: Partial<ParcelShipment> = {}): ParcelShipment => ({
  provider: 'delhivery',
  cancelled: false,
  courierChargePaise: null,
  packingCostPaise: null,
  ...over,
})

describe('estimateDelivery', () => {
  it('takes the highest real charge for that courier and state', () => {
    expect(estimateDelivery(rates, 'delhivery', 'HR', 10_000)).toBe(8_500)
    expect(estimateDelivery(rates, 'delhivery', 'hr', 10_000)).toBe(8_500)
  })

  it('any courier when none is known yet, else the store default', () => {
    expect(estimateDelivery(rates, null, 'HR', 10_000)).toBe(9_000)
    expect(estimateDelivery(rates, 'bluedart', 'HR', 10_000)).toBe(10_000)
    expect(estimateDelivery(rates, 'delhivery', 'KA', 12_000)).toBe(12_000)
    expect(estimateDelivery(rates, 'delhivery', null, 10_000)).toBe(10_000)
  })
})

describe('parcelCost', () => {
  it('a parcel not booked yet: box cost now and the cautious delivery, both estimated', () => {
    expect(parcelCost(parcel(), ctx())).toEqual({
      packingPaise: 800,
      packingEstimated: true,
      packingMissing: false,
      courierPaise: 8_500,
      courierEstimated: true,
      insurancePaise: 0,
      liveShipments: 0,
    })
  })

  it('a parcel not booked yet uses the courier quote saved at checkout when there is one', () => {
    // The state-wide maximum (8,500) was far above what checkout quoted for this route.
    const cost = parcelCost(parcel({ quotePaise: 1_600 }), ctx())
    expect(cost?.courierPaise).toBe(1_600)
    expect(cost?.courierEstimated).toBe(true)
    // No usable quote (backup order, or zero): the cautious estimate again.
    expect(parcelCost(parcel({ quotePaise: null }), ctx())?.courierPaise).toBe(8_500)
    expect(parcelCost(parcel({ quotePaise: 0 }), ctx())?.courierPaise).toBe(8_500)
  })

  it('once booked, the quote no longer counts', () => {
    const cost = parcelCost(
      parcel({ quotePaise: 1_600, shipments: [booked({ courierChargePaise: 7_200 })] }),
      ctx(),
    )
    expect(cost?.courierPaise).toBe(7_200)
  })

  it('a booked parcel uses its snapshot and the real charge', () => {
    const cost = parcelCost(
      parcel({
        boxCostPaise: 1_500,
        shipments: [booked({ courierChargePaise: 6_500, packingCostPaise: 800 })],
      }),
      ctx(),
    )
    expect(cost).toEqual({
      packingPaise: 800,
      packingEstimated: false,
      packingMissing: false,
      courierPaise: 6_500,
      courierEstimated: false,
      insurancePaise: 0,
      liveShipments: 1,
    })
  })

  it('a booking with no charge yet is estimated for its own courier', () => {
    const cost = parcelCost(parcel({ shipments: [booked({ provider: 'shiprocket' })] }), ctx())
    expect(cost).toMatchObject({ courierPaise: 9_000, courierEstimated: true })
  })

  it('no box cost: packing counts nothing and is flagged', () => {
    expect(parcelCost(parcel({ boxCostPaise: null }), ctx())).toMatchObject({
      packingPaise: 0,
      packingEstimated: false,
      packingMissing: true,
    })
  })

  it('nothing for gift cards, cancelled parcels, unbooked cancelled orders or no address', () => {
    expect(parcelCost(parcel({ shippable: false }), ctx())).toBeNull()
    expect(parcelCost(parcel({ cancelled: true }), ctx())).toBeNull()
    expect(parcelCost(parcel(), ctx({ orderCancelled: true }))).toBeNull()
    expect(parcelCost(parcel(), ctx({ shipsToAddress: false }))).toBeNull()
  })

  it('a cancelled consignment keeps its packing; its charge does not count', () => {
    const cost = parcelCost(
      parcel({
        shipments: [booked({ cancelled: true, courierChargePaise: 6_000, packingCostPaise: 800 })],
      }),
      ctx({ orderCancelled: true }),
    )
    expect(cost).toEqual({
      packingPaise: 800,
      packingEstimated: false,
      packingMissing: false,
      courierPaise: 0,
      courierEstimated: false,
      insurancePaise: 0,
      liveShipments: 0,
    })
  })

  it('a re-booked parcel counts its live consignment and the latest snapshot', () => {
    const cost = parcelCost(
      parcel({
        shipments: [
          booked({ cancelled: true, courierChargePaise: 6_000, packingCostPaise: 800 }),
          booked({ courierChargePaise: 7_000, packingCostPaise: 900 }),
        ],
      }),
      ctx(),
    )
    expect(cost).toMatchObject({
      packingPaise: 900,
      courierPaise: 7_000,
      courierEstimated: false,
      // Only the live booking sends tracking messages (order/profit.ts, messages).
      liveShipments: 1,
    })
  })
})

describe('shipping insurance', () => {
  it('a booking keeps its insurance before the 18% GST stored with it', () => {
    // #2532: ₹43.93 insurance with GST, as the bulk drawer charged it, is ₹37.23 before GST.
    expect(insuranceBeforeGst(4_393)).toBe(3_723)
    expect(insuranceBeforeGst(0)).toBe(0)
    expect(insuranceBeforeGst(null)).toBe(0)
    expect(insuranceBeforeGst(undefined)).toBe(0)
  })

  it('counts each live consignment, not a cancelled one, and nothing before booking', () => {
    const cost = parcelCost(
      parcel({
        shipments: [
          booked({ cancelled: true, courierChargePaise: 4_437, insurancePaise: 4_393 }),
          booked({ courierChargePaise: 4_437, insurancePaise: 4_393 }),
        ],
      }),
      ctx(),
    )
    expect(cost).toMatchObject({ courierPaise: 4_437, insurancePaise: 3_723 })
    expect(parcelCost(parcel(), ctx())?.insurancePaise).toBe(0)
  })
})

describe('abroad (order #2575: ShipGlobal Premium to GB showed the domestic ₹100)', () => {
  const abroadRates = buildDeliveryRates([
    ...[
      { provider: 'delhivery', stateCode: 'MN', chargePaise: 6_000 },
      { provider: 'shipglobal', stateCode: 'ENG', chargePaise: 380_000, country: 'GB' },
      { provider: 'shipglobal', stateCode: 'ENG', chargePaise: 410_000, country: 'gb' },
      { provider: 'shipglobal', stateCode: 'NY', chargePaise: 520_000, country: 'US' },
      // A US region code that is also an Indian state (Minnesota vs Manipur).
      { provider: 'shipglobal', stateCode: 'MN', chargePaise: 600_000, country: 'US' },
      { provider: 'fedex', stateCode: '', chargePaise: 450_000, country: 'AE' },
    ],
    { provider: 'delhivery', stateCode: 'HR', chargePaise: 8_500, country: 'IN' },
  ])
  const gb = (over: Partial<ParcelOrderContext> = {}) =>
    ctx({ rates: abroadRates, countryCode: 'GB', stateCode: 'ENG', ...over })

  it('a country is abroad unless it is India or missing', () => {
    expect(isAbroadCountry('GB')).toBe(true)
    expect(isAbroadCountry(' us ')).toBe(true)
    expect(isAbroadCountry('IN')).toBe(false)
    expect(isAbroadCountry('in')).toBe(false)
    expect(isAbroadCountry(null)).toBe(false)
    expect(isAbroadCountry('')).toBe(false)
  })

  it('charges abroad never leak into an Indian state of the same code', () => {
    expect(estimateDelivery(abroadRates, null, 'MN', 10_000)).toBe(6_000)
    expect(estimateDelivery(abroadRates, 'shipglobal', 'MN', 10_000)).toBe(10_000)
    expect(estimateDelivery(abroadRates, 'delhivery', 'HR', 10_000)).toBe(8_500)
  })

  it('estimates by courier and country, then any courier there, then anywhere abroad', () => {
    expect(estimateDeliveryAbroad(abroadRates, 'shipglobal', 'GB')).toBe(410_000)
    expect(estimateDeliveryAbroad(abroadRates, 'fedex', 'GB')).toBe(410_000)
    expect(estimateDeliveryAbroad(abroadRates, 'shipglobal', 'JP')).toBe(600_000)
    expect(estimateDeliveryAbroad(abroadRates, 'fedex', 'JP')).toBe(450_000)
    expect(estimateDeliveryAbroad(abroadRates, null, 'JP')).toBe(600_000)
    expect(estimateDeliveryAbroad(buildDeliveryRates([]), 'shipglobal', 'GB')).toBeNull()
  })

  it('not booked yet: the courier service the shopper paid for at checkout', () => {
    // ShipGlobal Premium quoted ₹4,040 before GST for the Statice Ryuko glasspad to BD9 4LT.
    const cost = parcelCost(parcel({ quotePaise: 404_000, quoteProvider: 'shipglobal' }), gb())
    expect(cost).toMatchObject({ courierPaise: 404_000, courierEstimated: true })
    expect(cost?.deliveryDefaultAbroad).toBeUndefined()
  })

  it('booked with that courier and no charge yet: still the checkout quote', () => {
    const cost = parcelCost(
      parcel({
        quotePaise: 404_000,
        quoteProvider: 'shipglobal',
        shipments: [booked({ provider: 'shipglobal' })],
      }),
      gb(),
    )
    expect(cost).toMatchObject({ courierPaise: 404_000, courierEstimated: true, liveShipments: 1 })
  })

  it('the real charge wins once known', () => {
    const cost = parcelCost(
      parcel({
        quotePaise: 404_000,
        quoteProvider: 'shipglobal',
        shipments: [booked({ provider: 'shipglobal', courierChargePaise: 398_500 })],
      }),
      gb(),
    )
    expect(cost).toMatchObject({ courierPaise: 398_500, courierEstimated: false })
  })

  it('booked with another courier than quoted: that courier to the country', () => {
    const cost = parcelCost(
      parcel({
        quotePaise: 404_000,
        quoteProvider: 'shipglobal',
        shipments: [booked({ provider: 'fedex' })],
      }),
      gb(),
    )
    expect(cost?.courierPaise).toBe(410_000)
  })

  it('no quote: recent charges to the country, never the domestic courier or state', () => {
    // defaultCourier is the store's first (domestic) courier: abroad it is not used.
    expect(parcelCost(parcel(), gb())?.courierPaise).toBe(410_000)
    expect(parcelCost(parcel({ quoteProvider: 'shipglobal' }), gb())?.courierPaise).toBe(410_000)
    expect(parcelCost(parcel(), gb({ countryCode: 'JP', stateCode: '13' }))?.courierPaise).toBe(
      600_000,
    )
    // A booking with no charge, no quote: its own courier's charges.
    const booking = parcel({ shipments: [booked({ provider: 'shipglobal' })] })
    expect(parcelCost(booking, gb({ countryCode: 'US', stateCode: 'NY' }))?.courierPaise).toBe(
      600_000,
    )
  })

  it('nothing abroad to go by: the store default, flagged', () => {
    const cost = parcelCost(parcel(), gb({ rates: buildDeliveryRates([]) }))
    expect(cost).toMatchObject({
      courierPaise: DEFAULT_DELIVERY_PAISE,
      courierEstimated: true,
      deliveryDefaultAbroad: true,
    })
  })

  it('in India the store default is never flagged', () => {
    const cost = parcelCost(parcel(), ctx({ rates: buildDeliveryRates([]) }))
    expect(cost?.courierPaise).toBe(DEFAULT_DELIVERY_PAISE)
    expect(cost?.deliveryDefaultAbroad).toBeUndefined()
  })

  it('in India a courier-pick provider does not change the estimate', () => {
    // quoteProvider is only filled for "Calculated by courier" picks; India keeps its steps.
    expect(parcelCost(parcel({ quoteProvider: 'shipglobal' }), ctx())?.courierPaise).toBe(8_500)
  })
})
