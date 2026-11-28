import type { CourierRateRow } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import { bulkBookRequest, bulkLines } from './bulk-ship-state'
import {
  bulkParcel,
  bulkSplit,
  type DraftOrder,
  type DraftParcel,
  type ParcelQuote,
  type ShipmentDraft,
} from './flow-state'

/* Bulk ship on an order that mixes an in-stock item (open parcel) with a pre-order item
   (on_hold parcel): only the ready parcel books; the pre-order parcel stays untouched. */

const parcel = (id: string, over: Partial<DraftParcel> = {}): DraftParcel => ({
  id,
  position: 1,
  locationName: null,
  lines: [
    {
      id: `line-${id}`,
      title: 'Glasspad',
      quantity: 1,
      imageUrl: null,
      sku: null,
      unitPricePaise: 249900,
      weightGrams: 300,
      availability: { inStock: 1, preorder: null, restockOn: null },
    },
  ],
  valuePaise: 249900,
  weightGrams: 820,
  dimensionsCm: { length: 48, width: 42, height: 4 },
  pickupLocationId: null,
  boxName: 'Glasspad box',
  ...over,
})

const order = (id: string, parcels: DraftParcel[], over: Partial<DraftOrder> = {}): DraftOrder => ({
  orderId: id,
  orderNumber: 1042,
  customerName: 'Riya Sharma',
  city: 'Bengaluru',
  pincode: '560038',
  line1: null,
  line2: null,
  stateCode: 'KA',
  phone: null,
  paymentStatus: 'paid',
  fulfillmentStatus: 'unfulfilled',
  paymentMode: 'prepaid',
  totalPaise: 499800,
  blocked: null,
  parcels,
  unitsOrdered: parcels.length,
  deliveryChoice: null,
  payOnlineRequestedAt: null,
  ...over,
})

const ready = parcel('p-ready', { status: 'open' })
const preorder = parcel('p-pre', { status: 'on_hold', position: 2 })
const mixed = order('o-mixed', [preorder, ready])

const row: CourierRateRow = {
  optionKey: 'delhivery',
  providerId: 'delhivery',
  providerName: 'delhivery',
  providerLabel: 'Delhivery',
  serviceId: null,
  charges: [],
  chargeableWeightGrams: null,
  pricePaise: 12550,
  minTransitDays: null,
  maxTransitDays: null,
  codAvailable: null,
  problem: null,
  problemDetail: null,
  deliveryBy: null,
  etaFromSettings: false,
  badges: ['recommended'],
  insurance: null,
}

const draft = (orders: DraftOrder[]): ShipmentDraft => ({
  couriers: [{ id: 'delhivery', label: 'Delhivery', hasRates: true, hasPickup: true }],
  boxes: [],
  defaultBoxId: null,
  pickupPlaces: [],
  orders,
  insureByDefault: false,
})

const quote = (orderId: string, fulfillmentOrderId: string) =>
  ({
    orderId,
    fulfillmentOrderId,
    chargedWeightGrams: 820,
    originPincode: '122001',
    options: [row],
    checkout: null,
  }) as ParcelQuote

const linesFor = (orders: DraftOrder[], quotes: ParcelQuote[]) =>
  bulkLines({
    draft: draft(orders),
    quotes: Object.fromEntries(quotes.map((q) => [q.orderId, q])),
    asking: new Set(),
    edits: {},
    rule: 'recommended',
    providerId: null,
    insuredAll: false,
  })

describe('bulkParcel', () => {
  it('takes the only parcel, whatever its status', () => {
    expect(bulkParcel(order('o1', [preorder]))).toEqual({ parcel: preorder, held: 0 })
  })

  it('takes the ready parcel and counts the pre-order parcels it leaves on hold', () => {
    expect(bulkParcel(mixed)).toEqual({ parcel: ready, held: 1 })
  })

  it('reads a parcel without a status as ready', () => {
    const legacy = parcel('p-legacy')
    expect(bulkParcel(order('o1', [legacy, preorder]))).toEqual({ parcel: legacy, held: 1 })
  })

  it('leaves out an order with several ready parcels', () => {
    const two = order('o1', [ready, parcel('p-2', { status: 'open', position: 2 })])
    expect(bulkParcel(two)).toEqual({ parcel: null, reason: 'several_parcels' })
  })

  it('leaves out an order whose every parcel waits for pre-order stock', () => {
    const waiting = order('o1', [preorder, parcel('p-3', { status: 'on_hold', position: 3 })])
    expect(bulkParcel(waiting)).toEqual({ parcel: null, reason: 'all_on_hold' })
  })
})

describe('bulkSplit with pre-order parcels', () => {
  it('keeps the mixed order with its ready parcel and says why the others are left out', () => {
    const several = order('o-several', [ready, parcel('p-2', { status: 'open', position: 2 })])
    const { ready: ok, skipped } = bulkSplit([mixed, several])
    expect(ok.map((r) => [r.order.orderId, r.parcel.id, r.held])).toEqual([
      ['o-mixed', 'p-ready', 1],
    ])
    expect(skipped.map((s) => [s.order.orderId, s.reason])).toEqual([
      ['o-several', 'several_parcels'],
    ])
  })
})

describe('bulk ship drawer on a mixed order', () => {
  it('books the ready parcel and leaves the pre-order parcel out of the request', () => {
    const lines = linesFor([mixed], [quote('o-mixed', 'p-ready')])
    const [line] = lines
    expect(line?.status).toBe('ready')
    expect(line?.parcel?.id).toBe('p-ready')
    expect(line?.held).toBe(1)

    const request = bulkBookRequest(lines, new Set(), {})
    expect(request.orderIds).toEqual(['o-mixed'])
    expect(request.parcelIds).toEqual({ 'o-mixed': 'p-ready' })
    // Nothing is split or kept: the pre-order parcel is never touched.
    expect(request.perOrder['o-mixed']?.keep).toBeUndefined()
  })

  it('shows a blocked row with its reason when several parcels are ready', () => {
    const several = order('o1', [ready, parcel('p-2', { status: 'open', position: 2 })])
    const [line] = linesFor([several], [])
    expect(line?.status).toBe('problem')
    expect(line?.problem).toEqual({ kind: 'blocked', reason: 'several_parcels' })
    expect(line?.held).toBe(0)
  })
})
