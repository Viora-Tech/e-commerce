/**
 * RapidShyp booked a heavier weight than we sent (order 2614, 19 Dec 2026: 1.08 kg sent, 3 kg
 * charged). Each item now carries its own weight and SKU, and the weight RapidShyp applied is
 * read back before a courier is put on.
 */
import { CourierError } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { RapidshypProvider } from '../src/rapidshyp'
import { expectedGrams, itemWeights, readWeight, skuOf } from '../src/weight'

type Body = Record<string, unknown>
type Route = (url: URL, body: Body) => Response | Promise<Response>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function fakeFetch(routes: Record<string, Route>) {
  const calls: { path: string; body: Body }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    const path = url.pathname.split('/').pop() ?? ''
    const body = init?.body ? JSON.parse(init.body as string) : {}
    calls.push({ path, body })
    return routes[path]?.(url, body) ?? new Response('not found', { status: 404 })
  }
  return { impl, calls, paths: () => calls.map((c) => c.path) }
}

const config = {
  apiKey: 'rs-test-key',
  storeName: 'DEFAULT',
  pickupAddressName: 'Waimers Sonipat',
  originPincode: '131028',
}

/** Order 2614 as we sent it: two products, 1.08 kg, 56 x 48 x 2 cm. */
const order2614 = {
  ...sampleShipment,
  orderNumber: 2614,
  serviceId: 'BD',
  serviceLabel: 'Blue Dart Air',
  weightGrams: 1080,
  dimensionsCm: { length: 56, width: 48, height: 2 },
  lines: [
    {
      title: 'Pad One',
      quantity: 1,
      unitPricePaise: 499900,
      sku: 'PAD-1',
      unitWeightGrams: 300,
    },
    { title: 'Pad Two', quantity: 1, unitPricePaise: 499900, sku: 'PAD-2', unitWeightGrams: 300 },
  ],
}

/** Get Order Info answering these applied weights in turn (the last one repeats). */
const infoWeights = (weights: unknown[]): Route => {
  let i = 0
  return () =>
    json({
      status: 'SUCCESS',
      order_status: 'PROCESSING',
      shipment_lines: [
        { shipment_id: 'S1', awb: '', applied_weight: weights[Math.min(i++, weights.length - 1)] },
      ],
    })
}

const routes = (more: Record<string, Route> = {}): Record<string, Route> => ({
  create_order: () =>
    json({ status: 'SUCCESS', order_id: '2614', shipment: [{ shipment_id: 'S1' }] }),
  order_update: () => json({ status: 'success', remarks: 'success' }),
  assign_awb: () => json({ status: 'SUCCESS', awb: 'BD-1' }),
  schedule_pickup: () => json({ status: 'SUCCESS' }),
  generate_label: () => json({ status: true, labelData: [] }),
  cancel_order: () => json({ status: true }),
  ...more,
})

const book = (f: ReturnType<typeof fakeFetch>, extra: Partial<typeof order2614> = {}) =>
  new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} }).createShipment({
    ...order2614,
    ...extra,
  })

describe('the parcel goes as one item at its own weight (2614, 2635)', () => {
  it("create_order: one item, a fresh SKU, the parcel weight and the items' total", async () => {
    const f = fakeFetch(routes())
    await book(f)
    const body = f.calls[0]?.body
    expect(body?.orderItems).toHaveLength(1)
    expect(body?.orderItems).toMatchObject([
      {
        itemName: expect.stringMatching(/^Order 2614.*: Pad One, Pad Two$/),
        sku: expect.stringMatching(/^ORDER-2614/),
        units: 1,
        productWeight: 1080,
      },
    ])
    expect(body?.packageDetails).toMatchObject({ packageWeight: 1080 })
  })

  it('the wrapper gets them too', async () => {
    const f = fakeFetch({
      wrapper: () =>
        json({ status: 'SUCCESS', orderCreated: true, shipment: [{ shipmentId: 'S1', awb: 'A' }] }),
    })
    await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment({
      ...order2614,
      serviceId: undefined,
    })
    expect(f.calls[0]?.body.orderItems).toMatchObject([
      { sku: expect.stringMatching(/^ORDER-2614/), units: 1, productWeight: 1080 },
    ])
  })

  const line = (quantity: number, unitWeightGrams?: number) => ({
    title: 'x',
    quantity,
    unitPricePaise: 1,
    unitWeightGrams,
  })
  const total = (lines: ReturnType<typeof line>[], w: number[]) =>
    lines.reduce((sum, l, i) => sum + l.quantity * (w[i] ?? 0), 0)

  it('shares packing by weight and adds up to the parcel', () => {
    const lines = [line(1, 900), line(1, 100)]
    expect(itemWeights(lines, 1200)).toEqual([1080, 120])
    const odd = [line(1, 500), line(3, 7), line(1, 33)]
    expect(total(odd, itemWeights(odd, 700))).toBe(700)
  })

  it('never goes over the parcel when units do not divide it, and is at most a few grams under', () => {
    const lines = [line(3, 100)]
    expect(itemWeights(lines, 500)).toEqual([166])
  })

  it('a missing or 0 g weight is never sent as 0: the other items stand in, or an even split', () => {
    expect(itemWeights([line(1, 300), line(1)], 700)).toEqual([350, 350])
    expect(itemWeights([line(1, 0), line(1)], 500)).toEqual([250, 250])
    expect(Math.min(...itemWeights([line(1, 5000), line(1, 1)], 100))).toBeGreaterThanOrEqual(1)
  })

  it('sends a SKU only when RapidShyp takes it (3 to 200 characters)', () => {
    expect(skuOf({ sku: ' PAD-1 ' })).toBe('PAD-1')
    expect(skuOf({ sku: 'A1' })).toBeUndefined()
    expect(skuOf({ sku: 'x'.repeat(201) })).toBeUndefined()
    expect(skuOf({})).toBeUndefined()
  })
})

describe('the weight RapidShyp applied is checked before a courier is put on', () => {
  it('books when it is what we sent', async () => {
    const f = fakeFetch(routes({ get_orders_info: infoWeights([1080]) }))
    const r = await book(f)
    expect(r.waybill).toBe('BD-1')
    expect(r.bookingNote).toBeUndefined()
    expect(f.paths()).not.toContain('order_update')
  })

  it('heavier: sets the package again, and books when that fixed it', async () => {
    const f = fakeFetch(routes({ get_orders_info: infoWeights([3000, 1080]) }))
    const r = await book(f)
    expect(r.waybill).toBe('BD-1')
    expect(f.paths().slice(0, 5)).toEqual([
      'create_order',
      'get_orders_info',
      'order_update',
      'get_orders_info',
      'assign_awb',
    ])
    expect(f.calls[2]?.body).toMatchObject({
      orderId: '2614',
      packageDetails: { packageWeight: 1080 },
    })
  })

  it.each([
    ['taken', () => json({ status: 'success' })],
    ['refused', () => json({ status: 'Failed' }, 400)],
  ])(
    'still heavier after Update Order was %s: takes the order back, no courier',
    async (_n, up) => {
      const f = fakeFetch(routes({ get_orders_info: infoWeights([3000]), order_update: up }))
      const error = await book(f).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(CourierError)
      const { message, kind } = error as CourierError
      expect(kind).toBe('rejected')
      expect(message).toContain('3 kg')
      expect(message).toContain('1.08 kg')
      expect(message).toContain('RapidShyp > Settings > Product')
      expect(message).toContain('Pad One (SKU PAD-1): 540 g')
      expect(message).toContain('We cancelled order 2614 on RapidShyp')
      expect(f.paths()).not.toContain('assign_awb')
      expect(f.paths().filter((p) => p === 'order_update')).toHaveLength(1)
      expect(f.calls.at(-1)).toMatchObject({ path: 'cancel_order', body: { orderId: '2614' } })
    },
  )

  it('books when the weight cannot be read: failed call, no field, 0, or another shipment', async () => {
    const line = (l: Body) => () => json({ status: 'SUCCESS', shipment_lines: [l] })
    for (const info of [
      () => json({ status: 'FAILED' }, 500),
      line({ shipment_id: 'S1' }),
      line({ shipment_id: 'S1', applied_weight: 0 }),
      line({ shipment_id: 'S1', applied_weight: 'n/a' }),
      line({ shipment_id: 'OTHER', applied_weight: 9000 }),
    ]) {
      const r = await book(fakeFetch(routes({ get_orders_info: info })))
      expect(r.waybill).toBe('BD-1')
      expect(r.bookingNote).toBeUndefined()
    }
  })

  it('a number that may be kilograms never refuses: it books and says so', async () => {
    const f = fakeFetch(routes({ get_orders_info: infoWeights([3]) }))
    const r = await book(f)
    expect(r.waybill).toBe('BD-1')
    expect(r.bookingNote).toContain('"3"')
    expect(r.bookingNote).toContain('1.08 kg')
    expect(f.paths()).not.toContain('cancel_order')
  })

  it('an order pushed earlier is checked too, and never cancelled by the booking', async () => {
    const f = fakeFetch(routes({ get_orders_info: infoWeights([3000]) }))
    const pushed = { externalOrderId: '2614', externalShipmentId: 'S1' }
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.createShipment({ ...order2614, pushed })).rejects.toThrow(
      /Cancel order 2614 in RapidShyp/,
    )
    expect(f.paths()).not.toContain('assign_awb')
    expect(f.paths()).not.toContain('cancel_order')
    expect(f.paths().filter((x) => x === 'order_update')).toHaveLength(1)
  })
})

describe('the weight seen only after the courier is on: a note, never a cancel', () => {
  it('assign_awb answers a heavier applied_weight', async () => {
    const f = fakeFetch(
      routes({ assign_awb: () => json({ awb: 'BD-1', applied_weight: 2433.399 }) }),
    )
    const r = await book(f)
    expect(r.waybill).toBe('BD-1')
    expect(r.bookingNote).toContain('RapidShyp booked 2.43 kg instead of 1.08 kg')
    expect(f.paths()).not.toContain('cancel_order')
  })

  it('the wrapper answers a heavier appliedWeight', async () => {
    const f = fakeFetch({
      wrapper: () =>
        json({
          orderCreated: true,
          shipment: [{ shipmentId: 'S1', awb: 'A', appliedWeight: 3000 }],
        }),
    })
    const r = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment({
      ...order2614,
      serviceId: undefined,
    })
    expect(r.bookingNote).toContain('RapidShyp booked 3 kg instead of 1.08 kg')
  })

  it('keeps the "Booked as 2614-1" note beside it', async () => {
    const f = fakeFetch(
      routes({
        create_order: (_u, b) =>
          b.orderId === '2614'
            ? json({ remarks: 'Order id already exists' }, 400)
            : json({ order_id: b.orderId, shipment: [{ shipment_id: 'S1' }] }),
        get_orders_info: () =>
          json({ status: 'SUCCESS', order_status: 'CANCELLED', shipment_lines: [] }),
        assign_awb: () => json({ awb: 'BD-1', applied_weight: 3000 }),
      }),
    )
    const r = await book(f)
    expect(r.bookingNote).toContain('Booked as 2614-1 on RapidShyp')
    expect(r.bookingNote).toContain('RapidShyp booked 3 kg instead of 1.08 kg')
  })
})

describe('readWeight', () => {
  const at = (grams: number) => ({ weightGrams: grams })

  it('allows the 500 g step the parcel is billed in, and 10% over', () => {
    expect(readWeight(1500, at(1080)).state).toBe('ok')
    expect(readWeight(1501, at(1080)).state).toBe('heavy')
    expect(readWeight(500, at(320)).state).toBe('ok')
    expect(readWeight(540, at(500)).state).toBe('ok')
    expect(readWeight(10600, at(10000)).state).toBe('ok')
    expect(readWeight(200, at(320)).state).toBe('ok')
  })

  it('compares with the box’s own volume when that is the heavier, as a courier bills it', () => {
    const box = { weightGrams: 320, dimensionsCm: { length: 56, width: 48, height: 2 } }
    expect(expectedGrams(box)).toBe(1076)
    expect(readWeight(1076, box).state).toBe('ok')
  })

  it('reads a written unit, and the right weight in either unit', () => {
    expect(readWeight('3 kg', at(1080))).toEqual({ state: 'heavy', grams: 3000 })
    expect(readWeight('1,600.0 g', at(1080))).toEqual({ state: 'heavy', grams: 1600 })
    expect(readWeight(1.08, at(1080)).state).toBe('ok')
    expect(readWeight(63, at(60)).state).toBe('ok')
    expect(readWeight(3, at(1080)).state).toBe('unclear')
    for (const raw of [null, undefined, '', 0, -5, 'n/a', {}, Number.NaN])
      expect(readWeight(raw, at(1080)).state).toBe('unknown')
  })
})
