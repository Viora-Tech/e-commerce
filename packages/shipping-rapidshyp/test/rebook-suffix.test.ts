/**
 * Booking under the next suffix when RapidShyp holds the order id (order 2580, 12 Dec 2026): it
 * had been cancelled in RapidShyp's panel, RapidShyp keeps an order id forever, and every rebook
 * stopped with "cancelled there". Now `2580-1`, `2580-2`... are tried; a live AWB is never copied.
 */
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { RapidshypProvider } from '../src/rapidshyp'

type Route = (url: URL, body: Record<string, unknown>) => Response | Promise<Response>

function fakeFetch(routes: Record<string, Route>) {
  const calls: { path: string; url: URL; body: Record<string, unknown> }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    const body = init?.body ? JSON.parse(init.body as string) : {}
    calls.push({ path: url.pathname.split('/').pop() ?? '', url, body })
    const route = Object.entries(routes).find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('not found', { status: 404 })
    return route(url, body)
  }
  return { impl, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const config = {
  apiKey: 'rs-test-key',
  storeName: 'DEFAULT',
  pickupAddressName: 'Waimers Sonipat',
  originPincode: '131028',
}

const API = '/rapidshyp/apis/v1'
const duplicate = () => json({ status: 'FAILED', remarks: 'Order id already exists' }, 400)

/** create_order: the ids in `taken` are refused as existing; any other is created, shipment S-<id>. */
const createOrder =
  (taken: string[]): Route =>
  (_url, body) => {
    const id = String(body.orderId)
    return taken.includes(id)
      ? duplicate()
      : json({ status: 'SUCCESS', order_id: id, shipment: [{ shipment_id: `S-${id}` }] })
  }

/** Get Order Info: each id's answer, by `order_id`. */
const ordersInfo =
  (byId: Record<string, Record<string, unknown>>): Route =>
  (url) => {
    const answer = byId[url.searchParams.get('order_id') ?? '']
    return answer ? json({ status: 'SUCCESS', ...answer }) : json({ status: 'FAILED' }, 400)
  }

const cancelledThere = { order_status: 'CANCELLED', shipment_lines: [] }

const bookingRoutes = {
  [`${API}/assign_awb`]: () =>
    json({ status: 'SUCCESS', awb: 'BD-NEW', courier_code: 'BD1', courier_name: 'Blue Dart Air' }),
  [`${API}/schedule_pickup`]: () => json({ status: 'SUCCESS', awb: 'BD-NEW' }),
  [`${API}/generate_label`]: () => json({ status: true, labelData: [] }),
}

const book = (fetchImpl: typeof fetch, extra: Partial<typeof sampleShipment> = {}) =>
  new RapidshypProvider({ ...config, fetchImpl, wait: async () => {} }).createShipment({
    ...sampleShipment,
    orderNumber: 2580,
    serviceId: 'BD1',
    serviceLabel: 'Blue Dart Air (RapidShyp)',
    ...extra,
  })

const created = (f: ReturnType<typeof fakeFetch>) =>
  f.calls.filter((c) => c.path === 'create_order').map((c) => c.body.orderId)

describe('RapidShyp rebook under the next suffix (order 2580)', () => {
  it('2580 cancelled in RapidShyp: books 2580-1 and says so on the timeline', async () => {
    const f = fakeFetch({
      [`${API}/create_order`]: createOrder(['2580']),
      [`${API}/get_orders_info`]: ordersInfo({ '2580': cancelledThere }),
      ...bookingRoutes,
    })
    const r = await book(f.impl)
    expect(created(f)).toEqual(['2580', '2580-1'])
    expect(r.waybill).toBe('BD-NEW')
    expect(r.providerRef).toBe('2580-1')
    expect(r.bookingNote).toBe(
      "Booked as 2580-1 on RapidShyp (2580 was cancelled there). Search 2580-1 in RapidShyp's Orders to find it.",
    )
    const assign = f.calls.find((c) => c.path === 'assign_awb')
    expect(assign?.body).toEqual({ shipment_id: 'S-2580-1', courier_code: 'BD1' })
  })

  it('2580-1 taken as well: books 2580-2', async () => {
    const f = fakeFetch({
      [`${API}/create_order`]: createOrder(['2580', '2580-1']),
      [`${API}/get_orders_info`]: ordersInfo({ '2580': cancelledThere, '2580-1': cancelledThere }),
      ...bookingRoutes,
    })
    const r = await book(f.impl)
    expect(created(f)).toEqual(['2580', '2580-1', '2580-2'])
    expect(r.providerRef).toBe('2580-2')
    expect(r.bookingNote).toContain(
      'Booked as 2580-2 on RapidShyp (2580 was cancelled there, 2580-1 was cancelled there)',
    )
  })

  it('a live AWB on 2580: that is the booking, no second copy', async () => {
    const f = fakeFetch({
      [`${API}/create_order`]: createOrder(['2580']),
      [`${API}/get_orders_info`]: ordersInfo({
        '2580': {
          order_status: 'READY_TO_SHIP',
          shipment_lines: [{ shipment_id: 'S-2580', awb: 'BD-LIVE', courier_name: 'Blue Dart' }],
        },
      }),
      ...bookingRoutes,
    })
    const r = await book(f.impl)
    expect(created(f)).toEqual(['2580'])
    expect(r).toMatchObject({ waybill: 'BD-LIVE', providerRef: '2580' })
    expect(r.bookingNote).toBeUndefined()
    expect(f.calls.map((c) => c.path)).not.toContain('assign_awb')
  })

  it('no courier picked (wrapper): a live AWB on 2580 is returned, never copied', async () => {
    const f = fakeFetch({
      [`${API}/wrapper`]: () => json({ status: 'FAILED', remarks: 'Order id already exists' }, 400),
      [`${API}/get_orders_info`]: ordersInfo({
        '2580': {
          order_status: 'READY_TO_SHIP',
          shipment_lines: [{ shipment_id: 'S-2580', awb: 'BD-LIVE', courier_name: 'Blue Dart' }],
        },
      }),
      [`${API}/generate_label`]: () => json({ status: true, labelData: [] }),
    })
    const r = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment({
      ...sampleShipment,
      orderNumber: 2580,
    })
    expect(r).toMatchObject({ waybill: 'BD-LIVE', providerRef: '2580' })
    expect(f.calls.filter((c) => c.path === 'wrapper')).toHaveLength(1)
  })

  it('our own cancel then rebook: the second booking goes as 2580-1 straight away', async () => {
    const f = fakeFetch({ [`${API}/create_order`]: createOrder([]), ...bookingRoutes })
    const r = await book(f.impl, { shipmentNumber: 2, usedOrderRefs: ['2580'] })
    expect(created(f)).toEqual(['2580-1'])
    expect(r.providerRef).toBe('2580-1')
    expect(r.bookingNote).toBeUndefined()
  })

  it('an order rebooked before -1 (2576 and 2576-2 stored) skips 2576-2', async () => {
    const f = fakeFetch({ [`${API}/create_order`]: createOrder([]), ...bookingRoutes })
    await book(f.impl, { orderNumber: 2576, shipmentNumber: 3, usedOrderRefs: ['2576', '2576-2'] })
    expect(created(f)).toEqual(['2576-3'])
  })

  it('label and cancel use the stored 2580-1', async () => {
    const shipment = { shipment_id: 'S-2580-1', awb: 'BD-NEW', shipment_status: 'READY_TO_SHIP' }
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])
    const f = fakeFetch({
      [`${API}/track_order`]: (_url, body) =>
        body.orderId === '2580-1'
          ? json({ success: true, records: [{ shipment_details: [shipment] }] })
          : json({ success: true, records: [] }),
      [`${API}/generate_label`]: (_url, body) =>
        json({
          status: true,
          labelData: (body.shipmentId as string[]).includes('S-2580-1')
            ? [{ shipmentId: 'S-2580-1', labelURL: 'https://rs.s3.test/S-2580-1.pdf' }]
            : [],
        }),
      '/S-2580-1.pdf': () => new Response(pdf, { headers: { 'content-type': 'application/pdf' } }),
      [`${API}/de_allocate_shipment`]: () => json({ status: true, remarks: 'de-allocated' }),
      [`${API}/cancel_order`]: () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const stored = { waybill: 'BD-NEW', providerRef: '2580-1' }
    const label = await p.getLabel('BD-NEW', stored)
    expect(label.contentType).toBe('application/pdf')
    expect(f.calls.filter((c) => c.path === 'track_order').map((c) => c.body)).toContainEqual({
      orderId: '2580-1',
    })
    await p.cancel(stored.providerRef, stored)
    const cancel = f.calls.find((c) => c.path === 'cancel_order')
    expect(cancel?.body).toMatchObject({ orderId: '2580-1' })
  })
})
