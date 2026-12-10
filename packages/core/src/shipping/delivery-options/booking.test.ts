/** SOURCE OF TRUTH: delivery option booking tests — WHAT: the saved route among the rate rows, its failure reason and fallback, product rules for orders without a route / WHY: booking must match what the shopper paid for. */
import { describe, expect, it } from 'vitest'
import type { CourierRateRow } from '../courier-rates'
import {
  type BookingContext,
  bookingPlan,
  deliveryForParcel,
  plainRowService,
  rowRoute,
  ruleDefaultRoute,
  savedRouteRow,
  withParcelIds,
} from './booking'
import { DeliveryOptionInputSchema, RouteRuleInputSchema } from './config'

const row = (
  over: Partial<CourierRateRow> & Pick<CourierRateRow, 'providerId'>,
): CourierRateRow => ({
  optionKey: `${over.providerId}:${over.serviceId ?? ''}`,
  providerName: over.providerId,
  providerLabel: over.providerId,
  serviceId: null,
  charges: [],
  chargeableWeightGrams: null,
  pricePaise: 10000,
  minTransitDays: 2,
  maxTransitDays: 3,
  codAvailable: true,
  problem: null,
  problemDetail: null,
  deliveryBy: '2026-11-04',
  etaFromSettings: false,
  badges: [],
  ...over,
})

const ROWS: CourierRateRow[] = [
  row({
    providerId: 'delhivery',
    providerName: 'Delhivery',
    serviceId: 'E',
    serviceLabel: 'Express',
    pricePaise: 10200,
    deliveryBy: '2026-11-05',
  }),
  row({
    providerId: 'shiprocket',
    providerName: 'Shiprocket',
    serviceId: '20',
    serviceLabel: 'Bluedart Air',
    carrier: 'Bluedart Air',
    pricePaise: 12800,
    deliveryBy: '2026-11-04',
  }),
  row({
    providerId: 'shiprocket',
    providerName: 'Shiprocket',
    serviceId: '30',
    serviceLabel: 'DTDC Surface',
    carrier: 'DTDC Surface',
    pricePaise: 5500,
  }),
]

const EXPRESS = {
  ...DeliveryOptionInputSchema.parse({ name: 'Express', speed: 'express', strategy: 'fastest' }),
  id: 'exp',
  position: 1,
}

const ctx = (over: Partial<BookingContext> = {}): BookingContext => ({
  delivery: {
    optionId: 'exp',
    optionName: 'Express',
    route: {
      key: 'shiprocket:20',
      providerId: 'shiprocket',
      channel: 'aggregator',
      carrier: 'Blue Dart',
      serviceId: '20',
      serviceLabel: 'Bluedart Air',
    },
    pickedBy: 'shopper',
    insured: true,
    insurancePaise: null,
    markupPaise: 0,
    courierCostPaise: 12800,
    promisedEarliest: null,
    promisedLatest: null,
    quoteSource: 'live',
  },
  option: EXPRESS,
  rules: [],
  settings: [],
  ...over,
})

describe('bookingPlan', () => {
  it('finds the route saved at checkout among the rate rows', () => {
    const plan = bookingPlan(ROWS, ctx(), { insured: true })
    expect(plan).toMatchObject({
      chosenKey: 'shiprocket:20',
      chosenProblem: null,
      fallbackKey: null,
    })
  })

  it('a saved route that fails gives the reason and the next route that still fits', () => {
    const failing = ROWS.map((r) =>
      r.optionKey === 'shiprocket:20'
        ? { ...r, problem: 'not_serviceable' as const, problemDetail: 'pincode not serviceable' }
        : r,
    )
    const plan = bookingPlan(failing, ctx(), { insured: true })
    expect(plan.chosenKey).toBeNull()
    expect(plan.chosenProblem).toBe('pincode not serviceable')
    // Express needs an express route that insures: Delhivery Express direct, not DTDC Surface.
    expect(plan.fallbackKey).toBe('delhivery:E')
  })

  it('a route whose app is gone is not offered', () => {
    const plan = bookingPlan(
      ROWS.filter((r) => r.providerId !== 'shiprocket'),
      ctx(),
      { insured: true },
    )
    expect(plan.chosenProblem).toBe('not_offered')
  })

  it('orders without a route still follow product route rules (Glasspads only on Delhivery)', () => {
    const glass = {
      ...RouteRuleInputSchema.parse({
        name: 'Glasspads',
        target: { kind: 'collections', values: ['c'] },
        routes: [{ carrier: 'delhivery' }],
      }),
      id: 'g',
      position: 0,
    }
    const plan = bookingPlan(ROWS, ctx({ delivery: null, option: null, rules: [glass] }), {
      insured: false,
    })
    expect(plan.allowedKeys).toEqual(['delhivery:E'])
    expect(plan.chosenKey).toBeNull()
  })

  it('reads a row as a route: carrier behind the aggregator, speed, insurance', () => {
    const r = rowRoute(ROWS[1] as CourierRateRow, [])
    expect(r).toMatchObject({
      carrier: 'Blue Dart',
      channel: 'aggregator',
      speed: 'express',
      insures: true,
    })
  })
})

/* A courier whose service list failed answers with one plain row (`quoteSingle`): key
   `delhivery`, no service. 10 Dec: bulk Create shipment showed only "Delhivery". */
const PLAIN_DELHIVERY = row({
  providerId: 'delhivery',
  providerName: 'Delhivery',
  providerLabel: 'Delhivery',
  optionKey: 'delhivery',
  serviceId: null,
})
const PLAIN_RAPIDSHYP = row({
  providerId: 'rapidshyp',
  providerName: 'RapidShyp',
  providerLabel: 'RapidShyp',
  optionKey: 'rapidshyp',
  serviceId: null,
})
const SURFACE_ROUTE = {
  key: 'delhivery:S',
  providerId: 'delhivery',
  channel: 'direct' as const,
  carrier: 'Delhivery',
  serviceId: 'S',
  serviceLabel: 'Surface',
}
const STANDARD = {
  ...DeliveryOptionInputSchema.parse({ name: 'Standard', speed: 'standard', strategy: 'cheapest' }),
  id: 'std',
  position: 0,
}
const onSurface = (): BookingContext => {
  const base = ctx({ option: STANDARD })
  return {
    ...base,
    delivery: {
      ...(base.delivery as NonNullable<BookingContext['delivery']>),
      optionId: 'std',
      route: SURFACE_ROUTE,
      insured: false,
    },
  }
}
const DELHIVERY = {
  id: 'delhivery',
  label: 'Delhivery',
  defaultServiceId: 'S',
  services: [
    { serviceId: 'S', serviceLabel: 'Surface' },
    { serviceId: 'E', serviceLabel: 'Express' },
  ],
}
const RAPIDSHYP = { id: 'rapidshyp', label: 'RapidShyp' }

describe('a courier plain row (its service list failed)', () => {
  it("is the shopper's pick when the saved route is on that courier, and books the saved service", () => {
    const rows = [PLAIN_DELHIVERY, ...ROWS.filter((r) => r.providerId !== 'delhivery')]
    const plan = bookingPlan(rows, onSurface(), { insured: false })
    // Marked chosenAtCheckout by `quoteShipments`: "Shopper's pick", not "can't be booked".
    expect(plan).toMatchObject({ chosenKey: 'delhivery', chosenProblem: null, fallbackKey: null })
    // Booking that row (serviceId null) sends Surface, the route the shopper paid for.
    expect(plainRowService(DELHIVERY, { route: SURFACE_ROUTE, ruleDefault: null })).toEqual({
      serviceId: 'S',
      serviceLabel: 'Surface',
      carrier: 'Delhivery',
    })
  })

  it('the exact service row wins over the plain row when both came back', () => {
    const exact = row({ providerId: 'delhivery', optionKey: 'delhivery:S', serviceId: 'S' })
    expect(savedRouteRow([PLAIN_DELHIVERY, exact], SURFACE_ROUTE)).toBe(exact)
  })

  it('a plain row of another courier never stands in for the saved route', () => {
    const plan = bookingPlan([PLAIN_RAPIDSHYP, ...ROWS.slice(1)], onSurface(), { insured: false })
    expect(plan.chosenKey).not.toBe('rapidshyp')
    expect(plan.chosenProblem).toBe('not_offered')
    expect(savedRouteRow([PLAIN_RAPIDSHYP], SURFACE_ROUTE)).toBeUndefined()
    // Booked on purpose anyway: RapidShyp does not take Delhivery's service.
    expect(plainRowService(RAPIDSHYP, { route: SURFACE_ROUTE, ruleDefault: null })).toBeNull()
  })

  it("no saved route: the courier's default service (Delhivery's Connect page mode)", () => {
    expect(plainRowService(DELHIVERY, { route: null, ruleDefault: null })).toMatchObject({
      serviceId: 'S',
      serviceLabel: 'Delhivery Surface',
    })
    expect(
      plainRowService({ ...DELHIVERY, defaultServiceId: 'E' }, { route: null, ruleDefault: null }),
    ).toMatchObject({ serviceId: 'E', serviceLabel: 'Delhivery Express' })
    // A saved route on another courier leaves this courier on its own default.
    const other = {
      ...SURFACE_ROUTE,
      key: 'rapidshyp:BD',
      providerId: 'rapidshyp',
      serviceId: 'BD',
    }
    expect(plainRowService(DELHIVERY, { route: other, ruleDefault: null })?.serviceId).toBe('S')
    // No default declared: the courier chooses (RapidShyp's priority).
    expect(plainRowService(RAPIDSHYP, { route: null, ruleDefault: null })).toBeNull()
  })

  it("a product rule's default route beats the courier default (mice on Delhivery Express)", () => {
    const mice = {
      ...RouteRuleInputSchema.parse({
        name: 'Mice',
        target: { kind: 'collections', values: ['m'] },
        routes: [{ carrier: 'delhivery' }],
        defaultRoute: { carrier: 'delhivery', channel: 'direct', speed: 'express' },
      }),
      id: 'm',
      position: 0,
    }
    const ruleDefault = ruleDefaultRoute([mice])
    expect(plainRowService(DELHIVERY, { route: null, ruleDefault })).toMatchObject({
      serviceId: 'E',
    })
    // A rule naming another courier's route leaves Delhivery on its own default.
    const bluedart = { carrier: 'bluedart', channel: 'any', speed: 'any' as const }
    expect(plainRowService(DELHIVERY, { route: null, ruleDefault: bluedart })?.serviceId).toBe('S')
    // A rule pinned to one exact service of an aggregator books that service.
    const pinned = {
      carrier: 'bluedart',
      channel: 'rapidshyp',
      speed: 'any' as const,
      serviceId: 'BD',
    }
    expect(plainRowService(RAPIDSHYP, { route: null, ruleDefault: pinned })?.serviceId).toBe('BD')
  })
})

describe('deliveryForParcel', () => {
  const saved = ctx().delivery as NonNullable<BookingContext['delivery']>
  const dtdc = {
    key: 'shiprocket:30',
    providerId: 'shiprocket',
    channel: 'aggregator' as const,
    carrier: 'DTDC',
    serviceId: '30',
    serviceLabel: 'DTDC Surface',
  }
  const parcelRoute = (locationId: string, onHold: boolean, route = dtdc) => ({
    locationId,
    onHold,
    route,
    insured: false,
    insurancePaise: null,
    markupPaise: 0,
    courierCostPaise: 5500,
    promisedEarliest: '2026-11-06',
    promisedLatest: '2026-11-08',
  })
  const split = {
    ...saved,
    parcels: [parcelRoute('loc-a', false, saved.route as typeof dtdc), parcelRoute('loc-b', false)],
  }

  it('a parcel of a split cart books the courier quoted for it', () => {
    const d = deliveryForParcel(split, { locationId: 'loc-b', status: 'open' })
    expect(d).toMatchObject({
      route: dtdc,
      insured: false,
      courierCostPaise: 5500,
      optionId: 'exp',
    })
    // Its booking plan finds that parcel's route among the rate rows.
    const plan = bookingPlan(ROWS, ctx({ delivery: d }), { insured: false })
    expect(plan.chosenKey).toBe('shiprocket:30')
  })

  it('a pre-order parcel at the same place takes the pre-order route first', () => {
    const both = {
      ...saved,
      parcels: [
        parcelRoute('loc-a', false, saved.route as typeof dtdc),
        parcelRoute('loc-a', true),
      ],
    }
    expect(deliveryForParcel(both, { locationId: 'loc-a', status: 'on_hold' })?.route).toEqual(dtdc)
    expect(deliveryForParcel(both, { locationId: 'loc-a', status: 'open' })?.route).toEqual(
      saved.route,
    )
  })

  it('a released pre-order parcel keeps its own route at a shared location (by parcel id)', () => {
    const both = {
      ...saved,
      parcels: [
        parcelRoute('loc-a', false, saved.route as typeof dtdc),
        parcelRoute('loc-a', true),
      ],
    }
    // Placing the order stamps each route with its parcel: in stock first, then the pre-order.
    const stamped = withParcelIds(both, [
      { id: 'fo-1', locationId: 'loc-a', status: 'open' },
      { id: 'fo-2', locationId: 'loc-a', status: 'on_hold' },
    ])
    expect(stamped?.parcels?.map((p) => p.fulfillmentOrderId)).toEqual(['fo-1', 'fo-2'])
    // Released: the pre-order parcel is `open` now, yet still books the pre-order route.
    const released = { id: 'fo-2', locationId: 'loc-a', status: 'open' }
    const d = deliveryForParcel(stamped ?? null, released)
    expect(d?.route).toEqual(dtdc)
    expect(d).not.toHaveProperty('fulfillmentOrderId')
    expect(deliveryForParcel(stamped ?? null, { ...released, id: 'fo-1' })?.route).toEqual(
      saved.route,
    )
    // Unstamped (an older order), the same parcel falls back to the location's in-stock route.
    expect(deliveryForParcel(both, released)?.route).toEqual(saved.route)
  })

  it('stamping uses each parcel once and leaves the order alone when nothing matches', () => {
    const made = [
      { id: 'fo-1', locationId: 'loc-a', status: 'open' },
      { id: 'fo-2', locationId: 'loc-b', status: 'open' },
    ]
    const stamped = withParcelIds(split, made)
    expect(stamped?.parcels?.map((p) => p.fulfillmentOrderId)).toEqual(['fo-1', 'fo-2'])
    // Already stamped, or no parcel at those places: the same object (no write).
    expect(withParcelIds(stamped, made)).toBe(stamped)
    expect(withParcelIds(split, [{ id: 'fo-9', locationId: 'loc-z', status: 'open' }])).toBe(split)
    expect(withParcelIds(saved, made)).toBe(saved)
  })

  it('the whole order, one parcel, or an unknown location: the order’s route unchanged', () => {
    expect(deliveryForParcel(split, null)).toBe(split)
    expect(deliveryForParcel(saved, { locationId: 'loc-b', status: 'open' })).toBe(saved)
    expect(deliveryForParcel(split, { locationId: 'loc-z', status: 'open' })).toBe(split)
    expect(deliveryForParcel(null, { locationId: 'loc-b', status: 'open' })).toBeNull()
  })
})
