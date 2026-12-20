/** SOURCE OF TRUTH: joined parcel route tests — WHAT: the order's saved courier routes after "Ship together" / WHY: booking and the shipping margin read one entry per parcel, never a parcel that is gone. */
import type { OrderDeliveryParcelRoute, OrderDeliveryRoute } from '@commerce/db'
import { describe, expect, it } from 'vitest'
import { deliveryForParcel } from './booking'
import { joinParcelRoutes, savedRouteKey } from './join-routes'
import { shippingMargin } from './margin'

const AIR = {
  key: 'delhivery:E',
  providerId: 'delhivery',
  channel: 'direct' as const,
  carrier: 'Delhivery',
  serviceId: 'E',
  serviceLabel: 'Express',
}
const SURFACE = { ...AIR, key: 'delhivery:S', serviceId: 'S', serviceLabel: 'Surface' }

const entry = (
  id: string,
  route: OrderDeliveryParcelRoute['route'],
  over: Partial<OrderDeliveryParcelRoute> = {},
): OrderDeliveryParcelRoute => ({
  locationId: 'home',
  onHold: false,
  fulfillmentOrderId: id,
  variantIds: [id],
  route,
  insured: false,
  insurancePaise: null,
  markupPaise: 0,
  courierCostPaise: 6000,
  promisedEarliest: '2026-12-20',
  promisedLatest: '2026-12-22',
  ...over,
})

const saved = (...parcels: OrderDeliveryParcelRoute[]): OrderDeliveryRoute => ({
  optionId: 'std',
  optionName: 'Standard',
  route: parcels[0]?.route ?? null,
  pickedBy: 'strategy',
  insured: false,
  insurancePaise: null,
  markupPaise: 0,
  courierCostPaise: 6000,
  promisedEarliest: null,
  promisedLatest: null,
  quoteSource: 'live',
  parcels,
})

const parcel = (id: string, status = 'open') => ({
  id,
  locationId: 'home',
  status,
  variantIds: [id],
})

const joined = [parcel('mouse'), parcel('pad', 'on_hold')]

describe('joinParcelRoutes', () => {
  it('leaves one entry: costs add up, the later promise stays, the margin is known once booked', () => {
    const delivery = joinParcelRoutes(
      saved(
        entry('mouse', SURFACE),
        entry('pad', SURFACE, {
          onHold: true,
          insured: true,
          insurancePaise: 2000,
          courierCostPaise: 7000,
          promisedLatest: '2026-12-26',
        }),
      ),
      { keptId: 'mouse', joined, others: [] },
    )
    expect(delivery.parcels).toEqual([
      expect.objectContaining({
        fulfillmentOrderId: 'mouse',
        variantIds: ['mouse', 'pad'],
        onHold: false,
        insured: true,
        courierCostPaise: 13000,
        insurancePaise: 2000,
        promisedLatest: '2026-12-26',
      }),
    ])
    expect(deliveryForParcel(delivery, parcel('mouse'))).toMatchObject({
      route: SURFACE,
      insured: true,
    })
    expect(shippingMargin(delivery, 15000, null, { mouse: 8000 })).toMatchObject({
      courierPaise: 8000,
      courierFrom: 'booking',
    })
  })

  it('changes nothing on an order with one courier for all of it', () => {
    const whole = { ...saved(), parcels: undefined, route: AIR }
    expect(joinParcelRoutes(whole, { keptId: 'mouse', joined, others: [] })).toBe(whole)
    expect(savedRouteKey(whole, parcel('mouse'))).toBeNull()
  })

  it('leaves another parcel’s route alone, and moves a late quote’s parcels along', () => {
    const delivery = joinParcelRoutes(
      {
        ...saved(
          entry('mouse', AIR),
          entry('pad', AIR),
          entry('third', SURFACE, { courierCostPaise: 9000 }),
        ),
        lateQuote: {
          courierCostPaise: 300,
          parcels: [
            { fulfillmentOrderId: 'mouse', courierCostPaise: 100 },
            { fulfillmentOrderId: 'pad', courierCostPaise: 200 },
          ],
        } as unknown as OrderDeliveryRoute['lateQuote'],
      },
      { keptId: 'mouse', joined, others: [parcel('third')] },
    )
    expect(delivery.parcels?.map((p) => [p.fulfillmentOrderId, p.courierCostPaise])).toEqual([
      ['mouse', 12000],
      ['third', 9000],
    ])
    expect(delivery.lateQuote?.parcels?.map((p) => p.fulfillmentOrderId)).toEqual([
      'mouse',
      'mouse',
    ])
  })
})
