import {
  CourierError,
  courierOrderRef,
  describeCourierFailureForStaff,
  pushCouriers,
} from '@commerce/shipping'
import { describeShippingProvider, sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { eddDaysFromToday } from '../src/edd'
import { readOrderInfo } from '../src/order-info'
import { RapidshypProvider, rapidshypFactory } from '../src/rapidshyp'
import { explainRapidshypRemark, rapidshypRefusal } from '../src/remarks'
import { mapRapidshypStatus } from '../src/status'

/** A date N days ahead on India's calendar, as RapidShyp writes it (DD-MM-YYYY). */
const istDaysAhead = (n: number) => {
  const d = new Date(Date.now() + 5.5 * 3600_000 + n * 86400000)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`
}

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

/** A fetch that records every call and answers from a route table. */
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: URL; init?: RequestInit | undefined }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    calls.push({ url, init })
    const route = Object.entries(routes).find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('not found', { status: 404 })
    return route(url, init)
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

describe('RapidshypProvider serviceability and rates', () => {
  it('reports serviceable with the widest transit range, and checks COD with a second call', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': (_url, init) => {
        const body = JSON.parse((init?.body as string) ?? '{}')
        const codList = body.cod
          ? [
              {
                courier_code: 'B',
                courier_name: 'Courier B',
                total_freight: 90,
                edd: istDaysAhead(5),
              },
            ]
          : [
              {
                courier_code: 'A',
                courier_name: 'Courier A',
                total_freight: 60,
                edd: istDaysAhead(3),
              },
              {
                courier_code: 'B',
                courier_name: 'Courier B',
                total_freight: 90,
                edd: istDaysAhead(5),
              },
            ]
        return json({ status: true, serviceable_courier_list: codList })
      },
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.checkServiceability({ originPincode: '131028', destinationPincode: '560001' })
    expect(r).toMatchObject({
      serviceable: true,
      codAvailable: true,
      minTransitDays: 3,
      maxTransitDays: 5,
    })
    const calls = f.calls.filter((c) => c.url.pathname.endsWith('/serviceabilty_check'))
    expect(calls).toHaveLength(2)
  })

  it('asks serviceability with and without COD at once, not one after the other (#1524)', async () => {
    let open = 0
    let peak = 0
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': async () => {
        open += 1
        peak = Math.max(peak, open)
        await new Promise((r) => setTimeout(r, 10))
        open -= 1
        return json({
          status: true,
          serviceable_courier_list: [{ courier_code: 'A', total_freight: 60 }],
        })
      },
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.checkServiceability({ originPincode: '131028', destinationPincode: '560001' })
    expect(peak).toBe(2)
  })

  it('checkout’s three asks share two calls: prepaid rates, COD rates and serviceability (#1524)', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': async () => {
        await new Promise((r) => setTimeout(r, 10))
        return json({
          status: true,
          serviceable_courier_list: [{ courier_code: 'A', total_freight: 60 }],
        })
      },
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const rate = (paymentMode: 'prepaid' | 'cod') => ({
      originPincode: '131028',
      destinationPincode: '560001',
      weightGrams: 500,
      declaredValuePaise: 199_900,
      paymentMode,
    })
    await Promise.all([
      p.quoteOptions(rate('prepaid')),
      p.quoteOptions(rate('cod')),
      p.checkServiceability({
        originPincode: '131028',
        destinationPincode: '560001',
        weightGrams: 500,
        declaredValue: 1999,
      }),
    ])
    const bodies = f.calls.map((c) => c.init?.body)
    expect(bodies).toHaveLength(2) // was 6
    expect(new Set(bodies).size).toBe(2)
    // A later ask is a fresh call: only calls in flight are shared.
    await p.quoteOptions(rate('prepaid'))
    expect(f.calls).toHaveLength(4)
  })

  it('is unserviceable, not an error, when no couriers are returned', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': () =>
        json({ status: true, serviceable_courier_list: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.checkServiceability({ originPincode: '131028', destinationPincode: '744101' })
    expect(r.serviceable).toBe(false)
  })

  it('quoteRate returns the cheapest courier', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': () =>
        json({
          status: true,
          serviceable_courier_list: [
            { courier_code: 'A', total_freight: 90, edd: '2026-10-01' },
            { courier_code: 'B', total_freight: 60, edd: '2026-09-30' },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.quoteRate({
      originPincode: '131028',
      destinationPincode: '560001',
      weightGrams: 500,
      declaredValuePaise: 199900,
      paymentMode: 'prepaid',
    })
    expect(r).toMatchObject({ pricePaise: 6000 })
  })

  it('quoteOptions returns every serviceable courier with COD flagged per courier', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': (_url, init) => {
        const body = JSON.parse((init?.body as string) ?? '{}')
        const list = body.cod
          ? [{ courier_code: 'B', courier_name: 'Xpressbees', total_freight: 90 }]
          : [
              {
                courier_code: 'A',
                courier_name: 'Delhivery Surface',
                parent_courier_name: 'Delhivery',
                total_freight: 60,
              },
              { courier_code: 'B', courier_name: 'Xpressbees', total_freight: 90 },
            ]
        return json({ status: true, serviceable_courier_list: list })
      },
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const options = await p.quoteOptions({
      originPincode: '131028',
      destinationPincode: '560001',
      weightGrams: 500,
      declaredValuePaise: 199900,
      paymentMode: 'prepaid',
    })
    expect(options).toHaveLength(2)
    expect(options.find((o) => o.serviceId === 'A')).toMatchObject({
      carrier: 'Delhivery',
      serviceLabel: 'Delhivery Surface',
      pricePaise: 6000,
      codAvailable: false,
    })
    expect(options.find((o) => o.serviceId === 'B')).toMatchObject({
      carrier: 'Xpressbees',
      codAvailable: true,
    })
  })

  it('maps a rejected/auth API key to an auth CourierError', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': () => new Response('', { status: 401 }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(
      p.checkServiceability({ originPincode: '131028', destinationPincode: '560001' }),
    ).rejects.toMatchObject({ kind: 'auth' })
    expect((await p.verifyCredentials()).ok).toBe(false)
  })
})

describe('RapidshypProvider createShipment (wrapper API)', () => {
  it('creates an order via the wrapper and reads AWB + label + pickup off one response', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({
          status: 'SUCCESS',
          orderId: 'ord-1',
          orderCreated: true,
          shipment: [
            {
              shipmentId: 'ship-1',
              awbGenerated: true,
              labelGenerated: true,
              pickupScheduled: true,
              awb: 'RS999',
              labelURL: 'https://labels/ship-1.pdf',
            },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({
      ...sampleShipment,
      paymentMode: 'prepaid',
      codAmountPaise: 0,
    })
    expect(r).toMatchObject({
      waybill: 'RS999',
      providerRef: 'ord-1',
      labelUrl: 'https://labels/ship-1.pdf',
    })

    const call = f.calls.find((c) => c.url.pathname.endsWith('/wrapper'))
    const body = JSON.parse(call?.init?.body as string)
    expect(body).toMatchObject({
      pickupAddressName: 'Waimers Sonipat',
      storeName: 'DEFAULT',
      paymentMethod: 'PREPAID',
    })
    expect(body.shippingAddress).toMatchObject({ pinCode: sampleShipment.to.pincode })
  })

  it('books the picked courier in two steps: create_order with no courier, then assign_awb', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({
          status: 'SUCCESS',
          remarks: 'Order created',
          order_id: '2471',
          shipment: [{ shipment_id: 'ship-1' }],
        }),
      '/rapidshyp/apis/v1/assign_awb': () =>
        json({ status: 'SUCCESS', awb: 'BD-1', courier_code: 'BD', courier_name: 'Blue Dart Air' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS', awb: 'BD-1' }),
      '/rapidshyp/apis/v1/generate_label': () =>
        json({ status: true, labelData: [{ shipmentId: 'ship-1', labelURL: 'https://l/bd.pdf' }] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({
      ...sampleShipment,
      orderNumber: 2471,
      serviceId: 'BD',
      serviceLabel: 'Blue Dart Air',
    })
    expect(r).toEqual({
      waybill: 'BD-1',
      providerRef: '2471',
      labelUrl: 'https://l/bd.pdf',
      bookedService: { id: 'BD', label: 'Blue Dart Air' },
      pickupScheduled: true,
    })

    const paths = f.calls.map((c) => c.url.pathname.split('/').pop())
    // Never the wrapper: it books by the account's courier priority (Amazon Shipping, 14 Nov).
    expect(paths).toEqual([
      'create_order',
      'get_orders_info', // the weight RapidShyp applied (#2614)
      'assign_awb',
      'schedule_pickup',
      'generate_label',
    ])
    const create = JSON.parse(f.calls[0]?.init?.body as string)
    expect(create).toMatchObject({ orderId: '2471', storeName: 'DEFAULT' })
    expect(create).not.toHaveProperty('courierCode')
    expect(JSON.parse(f.calls[2]?.init?.body as string)).toEqual({
      shipment_id: 'ship-1',
      courier_code: 'BD',
    })
  })

  it('reads the shipment id from a create_order answer of another shape', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: { shipmentId: 77 } }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-2' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({ ...sampleShipment, orderNumber: 2471, serviceId: 'BD' })
    expect(r.waybill).toBe('BD-2')
    const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
    expect(JSON.parse(assign?.init?.body as string)).toMatchObject({ shipment_id: '77' })
  })

  it('approves an order created with no shipment id and assigns the picked courier to the id it returns', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [] }),
      '/rapidshyp/apis/v1/approve_orders': () =>
        json({
          status: 'success',
          remark: 'Approved orders successfully',
          data: [{ order_id: '2471', shipment: [{ shipment_id: 'S26109999' }] }],
        }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-7' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} })
    const r = await p.createShipment({
      ...sampleShipment,
      orderNumber: 2471,
      serviceId: 'BD',
      serviceLabel: 'Blue Dart Air',
    })
    expect(r.waybill).toBe('BD-7')
    const paths = f.calls.map((c) => c.url.pathname.split('/').pop())
    expect(paths.slice(0, 4)).toEqual([
      'create_order',
      'approve_orders',
      'get_orders_info',
      'assign_awb',
    ])
    expect(JSON.parse(f.calls[1]?.init?.body as string)).toEqual({
      order_id: ['2471'],
      store_name: 'DEFAULT',
    })
    expect(JSON.parse(f.calls[3]?.init?.body as string)).toEqual({
      shipment_id: 'S26109999',
      courier_code: 'BD',
    })
  })

  it('finds the shipment id through Track Order when create_order sends none (shipment: [])', async () => {
    let lookups = 0
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({
          status: 'SUCCESS',
          remarks: 'order created successfully.',
          order_id: '2471-2',
          shipment: [],
        }),
      '/rapidshyp/apis/v1/track_order': () => {
        lookups += 1
        // The ask by order id alone comes back empty; the one with the phone finds it.
        return lookups < 2
          ? json({ success: true, records: [{ shipment_details: [] }] })
          : json({ success: true, records: [{ shipment_details: [{ shipment_id: 'S26103461' }] }] })
      },
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-9' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
    })
    const waits: number[] = []
    const p = new RapidshypProvider({
      ...config,
      fetchImpl: f.impl,
      wait: async (ms) => {
        waits.push(ms)
      },
    })
    const r = await p.createShipment({
      ...sampleShipment,
      orderNumber: 2471,
      serviceId: 'BD',
      serviceLabel: 'Blue Dart Air',
    })
    expect(r.waybill).toBe('BD-9')
    expect(waits).toEqual([])
    const track = f.calls.find((c) => c.url.pathname.endsWith('/track_order'))
    expect(JSON.parse(track?.init?.body as string)).toMatchObject({ orderId: '2471-2' })
    const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
    expect(JSON.parse(assign?.init?.body as string)).toMatchObject({
      shipment_id: 'S26103461',
      courier_code: 'BD',
    })
  })

  it('leaves the order on RapidShyp for the merchant when no shipment id can be found', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [] }),
      '/rapidshyp/apis/v1/track_order': () =>
        json({ status: false, remarks: 'Tracking data not found for your request.' }, 400),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} })
    const err = (await p
      .createShipment({
        ...sampleShipment,
        orderNumber: 2471,
        serviceId: 'BD',
        serviceLabel: 'Blue Dart Air',
      })
      .catch((e: unknown) => e)) as CourierError
    expect(err).toBeInstanceOf(CourierError)
    expect(err.kind).toBe('rejected')
    expect(err.message).toBe(
      'Order 2471 is now on RapidShyp without a courier: RapidShyp does not let us assign Blue Dart Air to a new order. Open order 2471 in RapidShyp and assign Blue Dart Air there, then add its AWB here with Ship › Shipped yourself.',
    )
    expect(err.reason).toContain('track_order: by order id:')
    // Staff see the instruction itself, not "the courier refused it".
    expect(describeCourierFailureForStaff(err)).toBe(err.message)
    // Kept, not cancelled; one quick round of asks (by order id, then with the phone).
    expect(f.calls.some((c) => c.url.pathname.endsWith('/cancel_order'))).toBe(false)
    expect(f.calls.filter((c) => c.url.pathname.endsWith('/track_order'))).toHaveLength(2)
    expect(f.calls.some((c) => c.url.pathname.endsWith('/assign_awb'))).toBe(false)
  })

  it('cancels the order it just created when RapidShyp refuses the picked courier', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [{ shipmentId: 'ship-1' }] }),
      '/rapidshyp/apis/v1/assign_awb': () =>
        json({ status: false, remarks: 'Awb can not assign with this shipment id' }, 400),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const err = await p
      .createShipment({
        ...sampleShipment,
        orderNumber: 2471,
        serviceId: 'BD',
        serviceLabel: 'Blue Dart Air',
      })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CourierError)
    expect(err).toMatchObject({
      kind: 'rejected',
      reason: 'Awb can not assign with this shipment id',
    })
    const message = (err as CourierError).message
    expect(message).toContain('Blue Dart Air')
    expect(message).toContain('We cancelled order 2471 on RapidShyp')
    expect(message.endsWith('(Awb can not assign with this shipment id)')).toBe(true)

    const cancel = f.calls.find((c) => c.url.pathname.endsWith('/cancel_order'))
    expect(JSON.parse(cancel?.init?.body as string)).toEqual({
      orderId: '2471',
      storeName: 'DEFAULT',
    })
    // No pickup or label for a shipment that never got a courier.
    expect(f.calls.some((c) => c.url.pathname.endsWith('/schedule_pickup'))).toBe(false)
  })

  it('says so when the order it created could not be cancelled either', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [{ shipmentId: 'ship-1' }] }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ status: 'FAILED', remarks: 'no courier' }),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: false, remarks: 'nope' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(
      p.createShipment({ ...sampleShipment, orderNumber: 2471, serviceId: 'BD' }),
    ).rejects.toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining('Order 2471 is still on RapidShyp'),
    })
  })

  it('books an order pushed earlier by assigning the picked courier to its shipment', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/order_update': () => json({ status: 'success', remarks: 'success' }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-3' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () =>
        json({ status: true, labelData: [{ labelURL: 'https://l/3.pdf' }] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({
      ...sampleShipment,
      serviceId: 'BD',
      pushed: { externalOrderId: '2471', externalShipmentId: 'ship-9' },
    })
    expect(r).toEqual({
      waybill: 'BD-3',
      providerRef: '2471',
      labelUrl: 'https://l/3.pdf',
      pickupScheduled: true,
    })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/create_order'))).toBe(false)
    expect(f.calls.some((c) => c.url.pathname.endsWith('/wrapper'))).toBe(false)
    const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
    expect(JSON.parse(assign?.init?.body as string)).toEqual({
      shipment_id: 'ship-9',
      courier_code: 'BD',
    })
  })

  it('updates a pushed order to the package being booked before assigning a courier (#2088)', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/order_update': () => json({ status: 'success', remarks: 'success' }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-88' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.createShipment({
      ...sampleShipment,
      serviceId: 'BDS',
      weightGrams: 1000,
      dimensionsCm: { length: 37, width: 14, height: 4 },
      pushed: { externalOrderId: '2088', externalShipmentId: 'ship-88' },
    })
    const paths = f.calls.map((c) => c.url.pathname.split('/').pop())
    expect(paths.slice(0, 3)).toEqual(['order_update', 'get_orders_info', 'assign_awb'])
    expect(JSON.parse(f.calls[0]?.init?.body as string)).toEqual({
      orderId: '2088',
      store_name: 'DEFAULT',
      packageDetails: {
        packageLength: 37,
        packageBreadth: 14,
        packageHeight: 4,
        packageWeight: 1000,
      },
    })
  })

  it('does not book a pushed order whose package RapidShyp would not update', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/order_update': () =>
        json({ status: 'failed', remarks: 'Order can not be updated' }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ awb: 'BD-88' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(
      p.createShipment({
        ...sampleShipment,
        serviceId: 'BDS',
        pushed: { externalOrderId: '2088', externalShipmentId: 'ship-88' },
      }),
    ).rejects.toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining('Order can not be updated'),
    })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/assign_awb'))).toBe(false)
  })

  it('leaves a pushed order alone when its courier is refused', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/order_update': () => json({ status: 'success', remarks: 'success' }),
      '/rapidshyp/apis/v1/assign_awb': () =>
        json({ status: false, remarks: 'Awb can not assign with this shipment id' }, 400),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(
      p.createShipment({
        ...sampleShipment,
        serviceId: 'BD',
        pushed: { externalOrderId: '2471', externalShipmentId: 'ship-9' },
      }),
    ).rejects.toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining('RapidShyp code BD'),
    })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/cancel_order'))).toBe(false)
  })

  it('falls back to assign_awb when the wrapper did not assign a courier', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({
          status: 'SUCCESS',
          orderId: 'ord-2',
          orderCreated: true,
          shipment: [{ shipmentId: 'ship-2', awbGenerated: false, pickupScheduled: false }],
        }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ status: 'SUCCESS', awb: 'RS888' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS', awb: 'RS888' }),
      '/rapidshyp/apis/v1/generate_label': () =>
        json({ status: true, labelData: [{ shipmentId: 'ship-2', labelURL: 'https://l/2.pdf' }] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment(sampleShipment)
    expect(r).toMatchObject({ waybill: 'RS888', labelUrl: 'https://l/2.pdf' })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/assign_awb'))).toBe(true)
    expect(f.calls.some((c) => c.url.pathname.endsWith('/schedule_pickup'))).toBe(true)
    expect(f.calls.some((c) => c.url.pathname.endsWith('/generate_label'))).toBe(true)
  })

  it('surfaces a rejected order', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({ status: 'FAILED', orderCreated: false, remarks: 'Invalid pincode' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.createShipment(sampleShipment)).rejects.toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining('Invalid pincode'),
    })
  })

  it('rejects when the wrapper and the assign_awb fallback both fail to produce an AWB', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({
          status: 'SUCCESS',
          orderId: 'ord-3',
          orderCreated: true,
          shipment: [{ shipmentId: 'ship-3', awbGenerated: false }],
        }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ status: 'FAILED', remarks: 'no courier' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.createShipment(sampleShipment)).rejects.toMatchObject({ kind: 'rejected' })
  })
})

describe('RapidshypProvider booking truth (#2082, 22 Nov 2026)', () => {
  const chosenRoutes = (assign: unknown, pickup: unknown = { status: 'SUCCESS' }) =>
    fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2082', shipment: [{ shipment_id: 'ship-82' }] }),
      '/rapidshyp/apis/v1/assign_awb': () => json(assign),
      '/rapidshyp/apis/v1/schedule_pickup': () => json(pickup),
      '/rapidshyp/apis/v1/generate_label': () =>
        json({ status: true, labelData: [{ labelURL: 'https://l/82.pdf' }] }),
    })

  it('sends the picked courier code and reports the courier RapidShyp actually booked', async () => {
    const f = chosenRoutes({
      status: 'SUCCESS',
      awb: 'BD-82',
      courier_code: 'BDS',
      courier_name: 'Blue Dart Surface',
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({
      ...sampleShipment,
      orderNumber: 2082,
      serviceId: 'AMZS',
      serviceLabel: 'Amazon Shipping Surface (RapidShyp)',
    })
    const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
    expect(JSON.parse(assign?.init?.body as string)).toEqual({
      shipment_id: 'ship-82',
      courier_code: 'AMZS',
    })
    expect(r.bookedService).toEqual({ id: 'BDS', label: 'Blue Dart Surface' })
  })

  it('says its rate quote is not its bill, so the quote is never saved as the charge (#2088)', () => {
    expect(new RapidshypProvider(config).quoteIsCharge).toBe(false)
  })

  it('sends the box and the weight in grams the merchant saw, not a 10 cm cube', async () => {
    const f = chosenRoutes({ status: 'SUCCESS', awb: 'BD-82' })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.createShipment({
      ...sampleShipment,
      serviceId: 'AMZS',
      weightGrams: 510,
      dimensionsCm: { length: 20, width: 20, height: 5 },
    })
    const create = JSON.parse(
      f.calls.find((c) => c.url.pathname.endsWith('/create_order'))?.init?.body as string,
    )
    expect(create.packageDetails).toEqual({
      packageLength: 20,
      packageBreadth: 20,
      packageHeight: 5,
      packageWeight: 510,
    })
  })

  it('still sends a 10 cm cube when the parcel has no box', async () => {
    const f = chosenRoutes({ status: 'SUCCESS', awb: 'BD-82' })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.createShipment({ ...sampleShipment, serviceId: 'AMZS', weightGrams: 510 })
    const create = JSON.parse(
      f.calls.find((c) => c.url.pathname.endsWith('/create_order'))?.init?.body as string,
    )
    expect(create.packageDetails).toMatchObject({ packageLength: 10, packageWeight: 510 })
  })

  it('says the pickup is scheduled only when schedule_pickup answers SUCCESS', async () => {
    const refused = chosenRoutes({ awb: 'BD-82' }, { status: 'FAILED', remarks: 'No slot' })
    const r = await new RapidshypProvider({ ...config, fetchImpl: refused.impl }).createShipment({
      ...sampleShipment,
      serviceId: 'AMZS',
    })
    expect(r.waybill).toBe('BD-82')
    expect(r.pickupScheduled).toBeUndefined()
  })

  it('reads the wrapper’s pickupScheduled flag and courier without asking for a pickup again', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({
          orderCreated: true,
          orderId: '2082',
          shipment: [
            {
              shipmentId: 'ship-82',
              awb: 'BD-82',
              pickupScheduled: true,
              courierCode: 'BDS',
              courierName: 'Blue Dart Surface',
              labelURL: 'https://l/82.pdf',
            },
          ],
        }),
    })
    const r = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment(
      sampleShipment,
    )
    expect(r).toMatchObject({
      pickupScheduled: true,
      bookedService: { id: 'BDS', label: 'Blue Dart Surface' },
    })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/schedule_pickup'))).toBe(false)
  })
})

describe('RapidshypProvider order ids', () => {
  const created = () =>
    json({
      orderId: 'x',
      orderCreated: true,
      shipment: [{ shipmentId: 's', awb: 'A1', pickupScheduled: true, labelURL: 'https://l' }],
    })
  const sentOrderId = (f: ReturnType<typeof fakeFetch>, i = 0) =>
    JSON.parse(f.calls[i]?.init?.body as string).orderId

  it('sends the order number, not our internal UUID', async () => {
    const f = fakeFetch({ '/rapidshyp/apis/v1/wrapper': created })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.createShipment({ ...sampleShipment, orderId: 'b3c1-uuid', orderNumber: 2471 })
    expect(sentOrderId(f)).toBe('2471')
  })

  it('suffixes the order’s later bookings: 2471-1, 2471-2 (first rebook is -1)', async () => {
    const f = fakeFetch({ '/rapidshyp/apis/v1/wrapper': created })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.createShipment({ ...sampleShipment, orderNumber: 2471, shipmentNumber: 2 })
    await p.createShipment({ ...sampleShipment, orderNumber: 2471, shipmentNumber: 3 })
    expect([sentOrderId(f, 0), sentOrderId(f, 1)]).toEqual(['2471-1', '2471-2'])
  })

  it('moves to the next suffix when RapidShyp already holds the id, and returns what it sent', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': (_url, init) => {
        const { orderId } = JSON.parse(init?.body as string)
        return orderId === '2471'
          ? json({ status: false, remarks: 'Order id already exists' }, 400)
          : json({
              orderCreated: true,
              shipment: [
                { shipmentId: 's', awb: 'A1', pickupScheduled: true, labelURL: 'https://l' },
              ],
            })
      },
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} })
    const r = await p.createShipment({ ...sampleShipment, orderNumber: 2471 })
    // 2471 is looked up first (nothing live there: no lookup routed), then 2471-1 is sent.
    const sent = f.calls
      .filter((c) => c.url.pathname.endsWith('/wrapper'))
      .map((c) => JSON.parse(c.init?.body as string).orderId)
    expect(sent).toEqual(['2471', '2471-1'])
    // No orderId echoed: cancel and tracking use the id that was sent.
    expect(r.providerRef).toBe('2471-1')
    expect(r.bookingNote).toContain('Booked as 2471-1 on RapidShyp (2471 was already used there)')
  })

  describe('a picked courier for an order an earlier booking left on RapidShyp', () => {
    const duplicate = () =>
      json({ status: false, remarks: 'Order already exists with this orderId' }, 400)
    const notTracked = () => json({ success: false, msg: 'Order not found', records: [] })
    const tracked = (detail: Record<string, unknown>) =>
      json({
        success: true,
        records: [{ shipment_details: [{ shipment_id: 'S-2526', ...detail }] }],
      })
    const book = (fetchImpl: typeof fetch) =>
      new RapidshypProvider({ ...config, fetchImpl, wait: async () => {} }).createShipment({
        ...sampleShipment,
        orderNumber: 2526,
        serviceId: 'EK2',
        serviceLabel: 'EKart Surface 2 Kg (RapidShyp)',
      })
    const failure = (fetchImpl: typeof fetch) =>
      book(fetchImpl).catch((e: unknown) => e) as Promise<CourierError>
    const paths = (f: ReturnType<typeof fakeFetch>) =>
      f.calls.map((c) => c.url.pathname.split('/').pop())
    const manual =
      'Order 2526 is already on RapidShyp from an earlier booking. Open order 2526 in RapidShyp (Orders, search 2526) and assign EKart Surface 2 Kg there, then add its AWB here with Ship › Shipped yourself.'

    it('finds that order and puts the picked courier on it, never a second copy', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': notTracked,
        '/rapidshyp/apis/v1/approve_orders': () =>
          json({
            status: 'success',
            data: [{ order_id: '2526', shipment: [{ shipment_id: 'S-2526' }] }],
          }),
        '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
        '/rapidshyp/apis/v1/assign_awb': () =>
          json({
            status: 'SUCCESS',
            awb: 'EK-1',
            courier_code: 'EK2',
            courier_name: 'EKart Surface 2 Kg',
          }),
        '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS', awb: 'EK-1' }),
        '/rapidshyp/apis/v1/generate_label': () =>
          json({
            status: true,
            labelData: [{ shipmentId: 'S-2526', labelURL: 'https://l/ek.pdf' }],
          }),
      })
      expect(await book(f.impl)).toEqual({
        waybill: 'EK-1',
        providerRef: '2526',
        labelUrl: 'https://l/ek.pdf',
        bookedService: { id: 'EK2', label: 'EKart Surface 2 Kg' },
        pickupScheduled: true,
      })
      // Get Order Info is not routed here (404): Track Order and Approve Order are the fallbacks,
      // and the package is updated before the approve.
      expect(paths(f)).toEqual([
        'create_order',
        'get_orders_info',
        'track_order',
        'track_order',
        'order_update',
        'approve_orders',
        'get_orders_info', // the weight (#2614)
        'assign_awb',
        'schedule_pickup',
        'generate_label',
      ])
      const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
      expect(JSON.parse(assign?.init?.body as string)).toEqual({
        shipment_id: 'S-2526',
        courier_code: 'EK2',
      })
      // One order id only: never 2526-2.
      expect(
        f.calls
          .filter((c) => c.url.pathname.endsWith('/create_order'))
          .map((c) => JSON.parse(c.init?.body as string).orderId),
      ).toEqual(['2526'])
    })

    it('returns the AWB the order already has, with its courier, and books nothing again', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': () =>
          tracked({ awb: 'BD-9', shipment_status: 'READY_TO_SHIP', courier_name: 'Blue Dart Air' }),
        '/rapidshyp/apis/v1/generate_label': () =>
          json({
            status: true,
            labelData: [{ shipmentId: 'S-2526', labelURL: 'https://l/bd.pdf' }],
          }),
      })
      expect(await book(f.impl)).toEqual({
        waybill: 'BD-9',
        providerRef: '2526',
        labelUrl: 'https://l/bd.pdf',
        bookedService: { label: 'Blue Dart Air' },
      })
      expect(paths(f)).toEqual(['create_order', 'get_orders_info', 'track_order', 'generate_label'])
    })

    it('gives the AWB to add by hand when RapidShyp does not name its courier', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': () =>
          tracked({ awb: 'BD-9', shipment_status: 'READY_TO_SHIP' }),
      })
      const err = await failure(f.impl)
      expect(err).toBeInstanceOf(CourierError)
      expect(err.message).toBe(
        'Order 2526 is already booked on RapidShyp from an earlier booking, on AWB BD-9, but RapidShyp did not say which courier. Check order 2526 in RapidShyp (Orders, search 2526), then add AWB BD-9 here with Ship › Shipped yourself.',
      )
      expect(paths(f)).toEqual(['create_order', 'get_orders_info', 'track_order'])
    })

    it('cancelled there under every id up to -9: says so, after trying each once', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': () =>
          tracked({
            awb: 'BD-9',
            shipment_status: 'CANCELLED',
            current_tracking_status_code: 'CAN',
          }),
      })
      const err = await failure(f.impl)
      expect(err.message).toBe(
        'RapidShyp already holds order ids 2526 to 2526-9, each cancelled or used there, so order 2526 could not be booked under a new id. Book it in RapidShyp under another order id, then add its AWB here with Ship › Shipped yourself.',
      )
      expect(paths(f).slice(0, 3)).toEqual(['create_order', 'get_orders_info', 'track_order'])
      expect(paths(f).filter((x) => x === 'create_order')).toHaveLength(10)
      expect(paths(f)).not.toContain('assign_awb')
    })

    it('reads a cancelled refusal from assign_awb the same way', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': notTracked,
        '/rapidshyp/apis/v1/approve_orders': () =>
          json({ status: 'success', data: [{ shipment: [{ shipment_id: 'S-2526' }] }] }),
        '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
        '/rapidshyp/apis/v1/assign_awb': () =>
          json({ status: 'FAILED', remarks: 'Order is cancelled' }, 400),
      })
      const err = await failure(f.impl)
      expect(err.message).toContain('RapidShyp already holds order ids 2526 to 2526-9')
      expect(err.reason).toContain('assign_awb: Order is cancelled')
    })

    it('keeps sending staff to RapidShyp when the courier is refused', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': notTracked,
        '/rapidshyp/apis/v1/approve_orders': () =>
          json({ status: 'success', data: [{ shipment: [{ shipment_id: 'S-2526' }] }] }),
        '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
        '/rapidshyp/apis/v1/assign_awb': () =>
          json({ status: 'FAILED', remarks: 'Courier not serviceable' }, 400),
      })
      const err = await failure(f.impl)
      expect(err).toBeInstanceOf(CourierError)
      expect(err.message).toBe(manual)
      expect(describeCourierFailureForStaff(err)).toBe(err.message)
      expect(err.reason).toContain('assign_awb: Courier not serviceable')
      expect(paths(f)).not.toContain('cancel_order')
    })

    it('keeps sending staff to RapidShyp when the order cannot be found', async () => {
      const f = fakeFetch({
        '/rapidshyp/apis/v1/create_order': duplicate,
        '/rapidshyp/apis/v1/track_order': notTracked,
        '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
        '/rapidshyp/apis/v1/approve_orders': () =>
          json({ status: 'failed', remark: 'Not approved' }),
      })
      const err = await failure(f.impl)
      expect(err.message).toBe(manual)
      expect(paths(f)).toEqual([
        'create_order',
        'get_orders_info',
        'track_order',
        'track_order',
        'order_update',
        'approve_orders',
      ])
    })

    describe('looked up with Get Order Info first (order 2529, 1 Dec 2026)', () => {
      const info = (body: Record<string, unknown>) => () => json({ status: 'SUCCESS', ...body })
      const approvedNoAwb = info({
        seller_order_id: '2526',
        order_status: 'APPROVED',
        shipment_lines: [{ shipment_id: 'S-2526', awb: '', courier_name: null }],
      })
      const assigned = () =>
        json({ status: 'SUCCESS', awb: 'SF-1', courier_code: 'EK2', courier_name: 'Shadowfax' })
      const finish = {
        '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS', awb: 'SF-1' }),
        '/rapidshyp/apis/v1/generate_label': () =>
          json({
            status: true,
            labelData: [{ shipmentId: 'S-2526', labelURL: 'https://l/sf.pdf' }],
          }),
      }

      it('books an order approved there with no AWB: package, then the courier, no approve', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': approvedNoAwb,
          '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
          '/rapidshyp/apis/v1/assign_awb': assigned,
          ...finish,
        })
        expect(await book(f.impl)).toMatchObject({
          waybill: 'SF-1',
          providerRef: '2526',
          bookedService: { id: 'EK2', label: 'Shadowfax' },
          pickupScheduled: true,
        })
        expect(paths(f)).toEqual([
          'create_order',
          'get_orders_info',
          'order_update',
          'get_orders_info', // the weight (#2614)
          'assign_awb',
          'schedule_pickup',
          'generate_label',
        ])
        const asked = f.calls[1]
        expect(asked?.init?.method ?? 'GET').toBe('GET')
        expect(asked?.url.searchParams.get('order_id')).toBe('2526')
        expect(asked?.url.searchParams.get('channel_order_id')).toBe('2526')
        expect(asked?.init?.headers).toMatchObject({ 'rapidshyp-token': 'rs-test-key' })
        const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
        expect(JSON.parse(assign?.init?.body as string)).toEqual({
          shipment_id: 'S-2526',
          courier_code: 'EK2',
        })
      })

      it('returns the AWB and courier Get Order Info shows, and books nothing again', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': info({
            order_status: 'READY_TO_SHIP',
            shipment_lines: [
              {
                shipment_id: 'S-old',
                awb: 'X-1',
                courier_name: 'Delhivery',
                shipment_status: 'CANCELLED',
              },
              { shipment_id: 'S-2526', awb: 'SF-9', courier_name: 'Shadowfax Surface 2 Kg' },
            ],
          }),
          ...finish,
        })
        expect(await book(f.impl)).toEqual({
          waybill: 'SF-9',
          providerRef: '2526',
          labelUrl: 'https://l/sf.pdf',
          bookedService: { label: 'Shadowfax Surface 2 Kg' },
        })
        expect(paths(f)).toEqual(['create_order', 'get_orders_info', 'generate_label'])
      })

      it('says the order is cancelled when Get Order Info shows it so', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': info({
            order_status: 'CANCELLED',
            shipment_lines: [],
          }),
        })
        expect((await failure(f.impl)).message).toContain('each cancelled or used there')
        expect(paths(f).slice(0, 3)).toEqual(['create_order', 'get_orders_info', 'create_order'])
      })

      it('falls back to Track Order when Get Order Info fails', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': () =>
            json({ status: 'FAILED', remark: 'Invalid request' }, 400),
          '/rapidshyp/apis/v1/track_order': () =>
            tracked({
              awb: 'BD-9',
              shipment_status: 'READY_TO_SHIP',
              courier_name: 'Blue Dart Air',
            }),
          ...finish,
        })
        expect(await book(f.impl)).toMatchObject({
          waybill: 'BD-9',
          bookedService: { label: 'Blue Dart Air' },
        })
        expect(paths(f)).toEqual([
          'create_order',
          'get_orders_info',
          'track_order',
          'generate_label',
        ])
      })

      it('updates the package before approving, so a refused package leaves the order unapproved', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': info({
            order_status: 'PENDING',
            shipment_lines: [],
          }),
          '/rapidshyp/apis/v1/track_order': notTracked,
          '/rapidshyp/apis/v1/order_update': () =>
            json({ status: 'FAILED', remarks: 'Invalid package details' }, 400),
          '/rapidshyp/apis/v1/approve_orders': () => json({ status: 'success' }),
        })
        const err = await failure(f.impl)
        expect(err.message).toContain('would not take this parcel')
        expect(paths(f)).toEqual([
          'create_order',
          'get_orders_info',
          'track_order',
          'track_order',
          'order_update',
        ])
      })

      // Order 2537 (5 Dec 2026): Update Order answered HTTP 400 and staff saw only "HTTP 400".
      describe('a refused Update Order always says why', () => {
        const pending = {
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': info({
            order_status: 'PENDING',
            shipment_lines: [],
          }),
          '/rapidshyp/apis/v1/track_order': notTracked,
        }
        const refusedWith = async (answer: () => Response) => {
          const f = fakeFetch({ ...pending, '/rapidshyp/apis/v1/order_update': answer })
          const err = await failure(f.impl)
          expect(paths(f)).not.toContain('approve_orders')
          expect(paths(f)).not.toContain('assign_awb')
          return err
        }

        it('names the fields RapidShyp did not update when it gives no remark', async () => {
          const err = await refusedWith(() =>
            json(
              {
                status: 'failure',
                partial_update: false,
                not_updated_fields: 'packageDetails',
                remarks: '',
              },
              400,
            ),
          )
          expect(err.message).toContain('RapidShyp said: not updated: packageDetails')
          expect(err.reason).toBe('order_update: not updated: packageDetails')
        })

        it('reads a remark nested under data, whatever the key case', async () => {
          const err = await refusedWith(() =>
            json({ status: 400, data: { Message: 'Order is not editable' } }, 400),
          )
          expect(err.message).toContain('RapidShyp said: Order is not editable')
        })

        it('shows a body with no known field in short, without links or tokens', async () => {
          const err = await refusedWith(() =>
            json(
              {
                status: 'FAILED',
                code: 'E42',
                token: 'secret-abc',
                labelUrl: 'https://s3.example/label.pdf',
                note: 'see https://panel.example/x',
              },
              400,
            ),
          )
          expect(err.message).toContain('"status":"FAILED"')
          expect(err.message).toContain('"code":"E42"')
          expect(err.message).toContain('[link]')
          expect(err.message).not.toContain('secret-abc')
          expect(err.message).not.toContain('https://')
        })

        it('says the reply was empty rather than only "HTTP 400"', async () => {
          const err = await refusedWith(() => new Response('', { status: 400 }))
          expect(err.message).toContain('returned HTTP 400 with an empty reply, no reason given')
        })

        it('sends staff to book on RapidShyp, since booking here would ask Update Order again', async () => {
          const err = await refusedWith(() => json({ remarks: 'Order can not be updated' }, 400))
          expect(err.kind).toBe('rejected')
          expect(err.message).toBe(
            "RapidShyp would not take this parcel's weight and size for order 2526, so it was not booked (it would bill the size it was first sent with). Open order 2526 in RapidShyp, set the package and book it there, then add its AWB here with Ship › Shipped yourself. RapidShyp said: Order can not be updated",
          )
        })

        it('reads a 200 that skipped the package: remark and fields', async () => {
          const err = await refusedWith(() =>
            json({ status: 'success', remarks: 'success', not_updated_fields: 'packageDetails' }),
          )
          expect(err.message).toContain('RapidShyp said: not updated: packageDetails')
        })
      })

      it('takes the shipment id Update Order answers with, approving after it', async () => {
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': info({
            order_status: 'PENDING',
            shipment_lines: [],
          }),
          '/rapidshyp/apis/v1/track_order': notTracked,
          '/rapidshyp/apis/v1/order_update': () =>
            json({ status: 'success', updated_shipment_details: [{ shipment_id: 'S-up' }] }),
          '/rapidshyp/apis/v1/approve_orders': () =>
            json({ status: 'success', remark: 'Approved orders successfully' }),
          '/rapidshyp/apis/v1/assign_awb': assigned,
          ...finish,
        })
        expect((await book(f.impl)).waybill).toBe('SF-1')
        expect(paths(f).slice(4, 8)).toEqual([
          'order_update',
          'approve_orders',
          'get_orders_info',
          'assign_awb',
        ])
        const assign = f.calls.find((c) => c.url.pathname.endsWith('/assign_awb'))
        expect(JSON.parse(assign?.init?.body as string)).toMatchObject({ shipment_id: 'S-up' })
      })

      it('asks Get Order Info again when Approve Order says "already approved" with no id', async () => {
        let asks = 0
        const f = fakeFetch({
          '/rapidshyp/apis/v1/create_order': duplicate,
          '/rapidshyp/apis/v1/get_orders_info': () => {
            asks += 1
            return asks < 2 ? json({ status: 'SUCCESS', shipment_lines: [] }) : approvedNoAwb()
          },
          '/rapidshyp/apis/v1/track_order': notTracked,
          '/rapidshyp/apis/v1/order_update': () => json({ status: 'success' }),
          '/rapidshyp/apis/v1/approve_orders': () =>
            json({
              status: 'FAILED',
              remark: 'Order/list already approved',
              success_count: 0,
              failure_count: 1,
              order_list: [],
            }),
          '/rapidshyp/apis/v1/assign_awb': assigned,
          ...finish,
        })
        expect((await book(f.impl)).waybill).toBe('SF-1')
        expect(paths(f)).toEqual([
          'create_order',
          'get_orders_info',
          'track_order',
          'track_order',
          'order_update',
          'approve_orders',
          'get_orders_info',
          'get_orders_info', // the weight (#2614)
          'assign_awb',
          'schedule_pickup',
          'generate_label',
        ])
      })

      it('reads camelCase names and a data wrapper', () => {
        expect(
          readOrderInfo({
            data: {
              orderStatus: 'APPROVED',
              shipmentLines: [{ shipmentId: 77, awb: null, parentCourierName: 'Shadowfax' }],
            },
          }),
        ).toEqual({ id: '77', said: '', orderStatus: 'APPROVED', courierName: 'Shadowfax' })
      })
    })
  })

  // 8 Dec 2026 (owner): pushed orders went as a 10 cm cube and Update Order refused every later
  // package change (2529, 2537, 2565), so RapidShyp gets its order only at booking time.
  it('is not sent orders in advance, but still takes back ones pushed before', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'Cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    expect(p.pushOrder).toBeUndefined()
    expect(pushCouriers([p])).toEqual([])
    await p.cancelPushedOrder({ externalOrderId: '2471', externalShipmentId: 'ship-5' })
    expect(f.calls.map((c) => c.url.pathname)).toEqual(['/rapidshyp/apis/v1/cancel_order'])
  })

  it('creates the order with the real package when a new order is booked', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [{ shipment_id: 'ship-5' }] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p
      .createShipment({
        ...sampleShipment,
        orderNumber: 2471,
        serviceId: 'BD',
        weightGrams: 1000,
        dimensionsCm: { length: 37, width: 14, height: 4 },
      })
      .catch(() => undefined)
    const create = f.calls.find((c) => c.url.pathname === '/rapidshyp/apis/v1/create_order')
    expect(JSON.parse(String(create?.init?.body))).toMatchObject({
      orderId: '2471',
      packageDetails: {
        packageLength: 37,
        packageBreadth: 14,
        packageHeight: 4,
        packageWeight: 1000,
      },
    })
    expect(f.calls.some((c) => c.url.pathname.endsWith('/order_update'))).toBe(false)
  })
})

describe('RapidShyp refusal messages', () => {
  it('explains "Invalid store name" and keeps RapidShyp’s words in brackets', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: false, remarks: 'Invalid store name' }, 400),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const err = await p
      .createShipment({ ...sampleShipment, serviceId: 'BD' })
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'rejected', reason: 'Invalid store name' })
    expect((err as CourierError).message).toBe(
      "RapidShyp didn't accept the Store name in Apps → RapidShyp → Connect. It is usually DEFAULT. (Invalid store name)",
    )
    expect(describeCourierFailureForStaff(err)).toBe((err as CourierError).message)
  })

  it('explains a remark sent in a 200 answer too', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/wrapper': () =>
        json({ status: 'FAILED', orderCreated: false, remarks: 'Invalid store name' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.createShipment(sampleShipment)).rejects.toMatchObject({
      message: expect.stringMatching(
        /^RapidShyp didn't accept the Store name.*\(Invalid store name\)$/,
      ),
    })
  })

  it('maps known remarks and leaves unknown ones alone', () => {
    expect(explainRapidshypRemark('Invalid Store Name')).toContain('Store name')
    expect(explainRapidshypRemark('Invalid pickup address name')).toContain('pickup location')
    expect(explainRapidshypRemark('Order id already exists')).toContain('order number')
    expect(explainRapidshypRemark('Insufficient wallet balance')).toContain('Recharge')
    expect(explainRapidshypRemark('Pincode not serviceable')).toContain('Pick another courier')
    expect(explainRapidshypRemark('Something new')).toBeNull()
    expect(explainRapidshypRemark('')).toBeNull()
    expect(rapidshypRefusal('RapidShyp rejected the order', 'Something new')).toBe(
      'RapidShyp rejected the order: Something new',
    )
    expect(rapidshypRefusal('RapidShyp rejected the order', undefined)).toBe(
      'RapidShyp rejected the order: no detail returned',
    )
  })

  it('keeps an unknown 4xx refusal as it was', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: false, remarks: 'odd thing' }, 400),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('2471')).rejects.toMatchObject({
      kind: 'unavailable',
      reason: 'odd thing',
    })
  })
})

describe('courierOrderRef', () => {
  it('is the order number for the first booking, suffixed after', () => {
    expect(courierOrderRef({ orderNumber: 2471 })).toBe('2471')
    expect(courierOrderRef({ orderNumber: 2471, shipmentNumber: 1 })).toBe('2471')
    expect(courierOrderRef({ orderNumber: 2471, shipmentNumber: 2 })).toBe('2471-1')
    expect(courierOrderRef({ orderNumber: 2471, shipmentNumber: 2 }, 1)).toBe('2471-2')
    expect(courierOrderRef({ orderNumber: 2471, shipmentNumber: 0 })).toBe('2471')
  })

  it('never sends an id an earlier shipment of the order went under (2576-2 from before -1)', () => {
    const order = { orderNumber: 2576, shipmentNumber: 3, usedOrderRefs: ['2576', '2576-2'] }
    expect(courierOrderRef(order)).toBe('2576-3')
    expect(courierOrderRef(order, 1)).toBe('2576-4')
    expect(courierOrderRef({ orderNumber: 2580, shipmentNumber: 2, usedOrderRefs: ['2580'] })).toBe(
      '2580-1',
    )
  })
})

describe('RapidshypProvider cancel', () => {
  it('cancels by the RapidShyp order id (providerRef), not the AWB', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('ord-1')).resolves.toBeUndefined()
    const call = f.calls.find((c) => c.url.pathname.endsWith('/cancel_order'))
    const body = JSON.parse(call?.init?.body as string)
    expect(body).toMatchObject({ orderId: 'ord-1', storeName: 'DEFAULT' })
  })

  it('throws rejected when RapidShyp declines the cancellation', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: false, remarks: 'already shipped' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('ord-1')).rejects.toMatchObject({ kind: 'rejected' })
  })

  const tracked = (awb: string, shipmentId: string) => () =>
    json({ success: true, records: [{ shipment_details: [{ shipment_id: shipmentId, awb }] }] })
  const bodyOf = (c: { init?: RequestInit | undefined }) => JSON.parse(c.init?.body as string)
  const ref = { waybill: '90768486933', providerRef: '2576' }

  it('frees the AWB with De-allocate Shipment, then cancels the order', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': tracked('90768486933', 'S-2576'),
      '/rapidshyp/apis/v1/de_allocate_shipment': () =>
        json({ status: true, remarks: 'Shipment successfully de-allocated.' }),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('2576', ref)).resolves.toBeUndefined()
    expect(f.calls.map((c) => c.url.pathname)).toEqual([
      '/rapidshyp/apis/v1/track_order',
      '/rapidshyp/apis/v1/de_allocate_shipment',
      '/rapidshyp/apis/v1/cancel_order',
    ])
    expect(bodyOf(f.calls[0] as (typeof f.calls)[number])).toEqual({ awb: '90768486933' })
    expect(bodyOf(f.calls[1] as (typeof f.calls)[number])).toEqual({
      orderId: '2576',
      shipmentId: 'S-2576',
    })
    expect(bodyOf(f.calls[2] as (typeof f.calls)[number])).toEqual({
      orderId: '2576',
      storeName: 'DEFAULT',
    })
  })

  it('still cancels when RapidShyp says the AWB is already de-allocated', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': tracked('90768486933', 'S-2576'),
      '/rapidshyp/apis/v1/de_allocate_shipment': () =>
        json({ status: false, remarks: 'Shipment already de-allocated' }, 400),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('2576', ref)).resolves.toBeUndefined()
    expect(f.calls.at(-1)?.url.pathname).toBe('/rapidshyp/apis/v1/cancel_order')
  })

  it('tries cancel once after a failed de-allocate, and names both remarks when it fails too', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': tracked('90768486933', 'S-2576'),
      '/rapidshyp/apis/v1/de_allocate_shipment': () =>
        json({ status: false, remarks: 'Pickup already requested' }),
      '/rapidshyp/apis/v1/cancel_order': () =>
        json({
          status: false,
          remarks:
            'Unable to Process cancellation at courier end . Please try again after some time',
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const err = (await p.cancel('2576', ref).catch((e: unknown) => e)) as CourierError
    expect(err).toBeInstanceOf(CourierError)
    expect(err.kind).toBe('rejected')
    expect(err.message).toContain(
      'RapidShyp could not free AWB 90768486933 (Pickup already requested). Deallocate it in the RapidShyp panel, then cancel again.',
    )
    expect(err.message).toContain('Unable to Process cancellation at courier end')
    expect(f.calls.filter((c) => c.url.pathname.endsWith('/cancel_order'))).toHaveLength(1)
  })

  it('a shipment already cancelled in the panel: names the choice in the cancel box (19 Dec 2026)', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({ success: false, remarks: 'Tracking data not found for your request.' }, 400),
      '/rapidshyp/apis/v1/cancel_order': () =>
        json({ status: false, remarks: 'Failure Response from BlueDart Tracking Service' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const error = (await p
      .cancel('2614', { waybill: '90775800570', providerRef: '2614' })
      .catch((e: unknown) => e)) as CourierError
    // Still a refusal: a live parcel during a tracking outage answers the same.
    expect(error).toBeInstanceOf(CourierError)
    expect(error.kind).toBe('rejected')
    expect(error.message).toContain(
      'If you already cancelled it in RapidShyp, choose "Already cancelled on the courier’s app" in the cancel box.',
    )
    expect(error.message).toContain('Tracking data not found for your request.')
    expect(error.message).toContain('Failure Response from BlueDart Tracking Service')
  })

  it('cancels anyway when de-allocate fails but cancel goes through', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () => json({ success: false, records: [] }),
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.cancel('2576', ref)).resolves.toBeUndefined()
    expect(f.calls.some((c) => c.url.pathname.endsWith('/de_allocate_shipment'))).toBe(false)
  })

  it('only cancels when there is no AWB or no RapidShyp order id', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.cancel('2576', { waybill: '', providerRef: '2576' })
    // An old shipment stored without providerRef: core passes the AWB as the order id.
    await p.cancel('90768486933', { waybill: '90768486933', providerRef: null })
    await p.cancel('2576')
    expect(f.calls.map((c) => c.url.pathname)).toEqual([
      '/rapidshyp/apis/v1/cancel_order',
      '/rapidshyp/apis/v1/cancel_order',
      '/rapidshyp/apis/v1/cancel_order',
    ])
  })
})

describe('mapRapidshypStatus', () => {
  it('maps tracking status codes', () => {
    expect(mapRapidshypStatus('DEL', undefined)).toBe('delivered')
    expect(mapRapidshypStatus('RTO_DEL', undefined)).toBe('rto')
    expect(mapRapidshypStatus('CAN', undefined)).toBe('cancelled')
    expect(mapRapidshypStatus('OFD', undefined)).toBe('out_for_delivery')
    expect(mapRapidshypStatus('PUC', undefined)).toBe('picked_up')
    expect(mapRapidshypStatus('SCB', undefined)).toBe('created')
    expect(mapRapidshypStatus('INT', undefined)).toBe('in_transit')
  })

  it('falls back to the coarse shipment_status text when there is no code', () => {
    expect(mapRapidshypStatus(undefined, 'DELIVERED')).toBe('delivered')
    expect(mapRapidshypStatus(undefined, 'READY_TO_SHIP')).toBe('created')
    expect(mapRapidshypStatus(undefined, 'something unrecognised')).toBe('in_transit')
  })

  it('never reads an undelivered attempt as delivered', () => {
    expect(mapRapidshypStatus(undefined, 'UNDELIVERED')).toBe('in_transit')
    expect(mapRapidshypStatus(undefined, 'NOT DELIVERED')).toBe('in_transit')
  })
})

describe('RapidshypProvider track', () => {
  it('maps a delivered scan and builds events from track_scans', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({
          success: true,
          records: [
            {
              shipment_details: [
                {
                  awb: 'RS999',
                  shipment_status: 'DELIVERED',
                  current_tracking_status_code: 'DEL',
                  current_tracking_status_desc: 'Delivered',
                  current_status_date: '2026-09-20 10:00:00',
                  track_scans: [
                    { status_code: 'PUC', status_description: 'Picked up', date: '2026-09-18' },
                    { status_code: 'DEL', status_description: 'Delivered', date: '2026-09-20' },
                  ],
                },
              ],
            },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const t = await p.track('RS999')
    expect(t.status).toBe('delivered')
    expect(t.events).toHaveLength(2)
    expect(t.events[0]?.status).toBe('picked_up')
    expect(t.events[1]?.status).toBe('delivered')
  })

  it('reads scan times as India time, in either date order, and skips an odd one', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({
          success: true,
          records: [
            {
              shipment_details: [
                {
                  awb: 'RS999',
                  shipment_status: 'IN_TRANSIT',
                  current_tracking_status_code: 'INT',
                  track_scans: [
                    { status_code: 'PUC', date: '18-09-2026 10:00:00' },
                    { status_code: 'INT', date: '2026-09-19 08:00:00' },
                    { status_code: 'INT', date: 'sometime soon' },
                  ],
                },
              ],
            },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const t = await p.track('RS999')
    const times = t.events.map((e) => e.at)
    expect(times).toContain('2026-09-18T04:30:00.000Z')
    expect(times).toContain('2026-09-19T02:30:00.000Z')
    // An unreadable time is left out, never dated 1 Jan 1970 (28 Nov 2026).
    expect(t.events).toHaveLength(2)
    expect(times.some((at) => at.startsWith('1970'))).toBe(false)
  })

  it('maps an undelivered scan so the shared NDR detector picks it up', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({
          success: true,
          records: [
            {
              shipment_details: [
                {
                  awb: 'RS999',
                  shipment_status: 'IN_TRANSIT',
                  current_tracking_status_code: 'UND',
                  current_tracking_status_desc: 'Undelivered - consignee not available',
                  current_status_date: '2026-09-19',
                  track_scans: [],
                },
              ],
            },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const t = await p.track('RS999')
    expect(t.status).toBe('in_transit')
    expect(t.events[0]?.description.toLowerCase()).toContain('undelivered')
  })

  it('maps an RTO code to rto', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({
          success: true,
          records: [
            {
              shipment_details: [
                {
                  awb: 'RS999',
                  shipment_status: 'RTO',
                  current_tracking_status_code: 'RTO_DEL',
                  track_scans: [],
                },
              ],
            },
          ],
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const t = await p.track('RS999')
    expect(t.status).toBe('rto')
  })

  it('throws bad_response when RapidShyp has no record of the AWB', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () => json({ success: false, records: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.track('RS999')).rejects.toMatchObject({ kind: 'bad_response' })
  })
})

describe('RapidshypProvider ndrAction', () => {
  it('reattempts with an updated address/phone', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/ndr/action': () => json({ status: 'SUCCESS', remarks: 'ok' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.ndrAction({
      waybill: 'RS999',
      action: 'reattempt',
      phone: '9999999999',
      address: 'New address',
    })
    expect(r.accepted).toBe(true)
    const call = f.calls.find((c) => c.url.pathname.endsWith('/ndr/action'))
    const body = JSON.parse(call?.init?.body as string)
    expect(body).toMatchObject({ awb: 'RS999', action: 'REATTEMPT', address1: 'New address' })
  })

  it('maps rto to RETURN', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/ndr/action': () => json({ status: 'SUCCESS' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await p.ndrAction({ waybill: 'RS999', action: 'rto' })
    const call = f.calls.find((c) => c.url.pathname.endsWith('/ndr/action'))
    const body = JSON.parse(call?.init?.body as string)
    expect(body.action).toBe('RETURN')
  })

  it('throws rejected when RapidShyp declines the NDR action', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/ndr/action': () => json({ status: 'FAILED', remarks: 'window expired' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.ndrAction({ waybill: 'RS999', action: 'reattempt' })).rejects.toMatchObject({
      kind: 'rejected',
    })
  })
})

describe('RapidshypProvider createReturnPickup', () => {
  it('books a reverse pickup: serviceability -> create_return -> return_schedule_pickup', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': (_url, init) => {
        const body = JSON.parse((init?.body as string) ?? '{}')
        expect(body.is_return).toBe(true)
        return json({
          status: true,
          serviceable_courier_list: [{ courier_code: 'RC1', courier_name: 'Delhivery Reverse' }],
        })
      },
      '/rapidshyp/apis/v1/create_return': () =>
        json({ status: 'success', order_id: 'ret-1', shipment: [{ shipment_id: 'rship-1' }] }),
      '/rapidshyp/apis/v1/return_schedule_pickup': () =>
        json({ status: 'SUCCESS', shipmentId: 'rship-1', awb: 'RRS777', courierCode: 'RC1' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createReturnPickup({
      returnId: 'return-1',
      reference: 'R-1-1044',
      orderNumber: 1044,
      from: sampleShipment.to,
      to: sampleShipment.from,
      lines: sampleShipment.lines,
      valuePaise: sampleShipment.valuePaise,
      weightGrams: sampleShipment.weightGrams,
    })
    expect(r).toMatchObject({ waybill: 'RRS777', providerRef: 'rship-1' })
  })

  it('rejects when no courier is serviceable for the return leg', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/serviceabilty_check': () =>
        json({ status: true, serviceable_courier_list: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(
      p.createReturnPickup({
        returnId: 'return-1',
        reference: 'R-1-1044',
        orderNumber: 1044,
        from: sampleShipment.to,
        to: sampleShipment.from,
        lines: sampleShipment.lines,
        valuePaise: sampleShipment.valuePaise,
        weightGrams: sampleShipment.weightGrams,
      }),
    ).rejects.toMatchObject({ kind: 'rejected' })
  })
})

describe('RapidshypProvider pickup locations', () => {
  it('lists registered pickup locations, wrapping a single object into an array', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/fetch_pickup_location': () =>
        json({
          pickup_name: 'Waimers Sonipat',
          city: 'Sonipat',
          pin_code: '131028',
          status: 'enabled',
        }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const locations = await p.listPickupLocations()
    expect(locations).toEqual([
      { name: 'Waimers Sonipat', city: 'Sonipat', pincode: '131028', status: 'enabled' },
    ])
  })

  it('creates a pickup location', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create/pickup_location': () =>
        json({ status: 'success', pickup_location_name: 'Warehouse1' }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createPickupLocation({
      addressName: 'Warehouse1',
      contactName: 'Cristiano Ronaldo',
      contactNumber: '9999999999',
      addressLine1: '123 Main St',
      pincode: '110001',
    })
    expect(r).toEqual({ pickupLocationName: 'Warehouse1' })
  })
})

describe('rapidshypFactory', () => {
  it('requires an API key, store name, pickup nickname and origin pincode', () => {
    expect(rapidshypFactory.validateConfig({})).toMatchObject({ ok: false })
    const r = rapidshypFactory.validateConfig({ ...config, baseUrl: ' ' })
    expect(r).toMatchObject({ ok: true, config: { apiKey: config.apiKey, baseUrl: undefined } })
  })

  it('rejects a malformed origin pincode', () => {
    const r = rapidshypFactory.validateConfig({ ...config, originPincode: '123' })
    expect(r).toMatchObject({ ok: false })
  })

  it('declares the confirmed capabilities', () => {
    expect(rapidshypFactory.capabilities).toEqual([
      'serviceability',
      'rates',
      'create_shipment',
      'label',
      'tracking',
      'cancel',
      'ndr',
      'pickup',
      'reverse_pickup',
      'pickup_at_booking',
    ])
  })
})

describeShippingProvider('rapidshyp (offline)', {
  create: () =>
    new RapidshypProvider({
      ...config,
      fetchImpl: async () => {
        throw new CourierError('unavailable', 'rapidshyp', 'offline')
      },
    }),
})

const live = process.env.RAPIDSHYP_API_KEY
if (live) {
  describeShippingProvider('rapidshyp (live)', {
    live: true,
    create: () =>
      new RapidshypProvider({
        apiKey: live,
        storeName: process.env.RAPIDSHYP_STORE_NAME ?? 'DEFAULT',
        pickupAddressName: process.env.RAPIDSHYP_PICKUP ?? 'Waimers',
        originPincode: process.env.RAPIDSHYP_ORIGIN_PIN ?? '131028',
      }),
  })
}

describe('rapidshypFactory base URL', () => {
  it('only accepts the courier own https hosts, since the stored token is sent there', () => {
    expect(
      rapidshypFactory.validateConfig({ ...config, baseUrl: 'https://api.rapidshyp.com' }),
    ).toMatchObject({ ok: true })
    expect(
      rapidshypFactory.validateConfig({ ...config, baseUrl: 'https://attacker.example' }),
    ).toMatchObject({
      ok: false,
    })
    expect(
      rapidshypFactory.validateConfig({ ...config, baseUrl: 'https://10.0.0.5' }),
    ).toMatchObject({
      ok: false,
    })
  })
})

describe('eddDaysFromToday', () => {
  const now = Date.parse('2026-11-10T05:00:00Z') // 10:30 in India

  it('reads RapidShyp’s documented DD-MM-YYYY dates', () => {
    expect(eddDaysFromToday('13-11-2026', now)).toBe(3)
    expect(eddDaysFromToday('16-11-2026', now)).toBe(6)
  })

  it('still reads YYYY-MM-DD and a date with a time after it', () => {
    expect(eddDaysFromToday('2026-11-13', now)).toBe(3)
    expect(eddDaysFromToday('2026-11-13 18:00:00', now)).toBe(3)
    expect(eddDaysFromToday('13/11/2026', now)).toBe(3)
  })

  it('gives nothing for a past, empty or unreadable date', () => {
    expect(eddDaysFromToday('09-11-2026', now)).toBeNull()
    expect(eddDaysFromToday('', now)).toBeNull()
    expect(eddDaysFromToday(undefined, now)).toBeNull()
    expect(eddDaysFromToday('soon', now)).toBeNull()
    expect(eddDaysFromToday('31-02-2026', now)).toBeNull()
  })
})

describe('RapidshypProvider getLabel', () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
  const labelRoutes = (extra: Record<string, Route> = {}) => ({
    '/rapidshyp/apis/v1/track_order': () =>
      json({
        success: true,
        records: [{ shipment_details: [{ shipment_id: 'S9', awb: 'AWB9' }] }],
      }),
    '/rapidshyp/apis/v1/generate_label': () =>
      json({
        status: true,
        labelData: [{ shipmentId: 'S9', labelURL: 'https://rapidshyp-public.s3.test/L9.pdf' }],
      }),
    '/L9.pdf': () => new Response(pdf, { headers: { 'content-type': 'application/pdf' } }),
    ...extra,
  })

  it('finds the shipment by AWB, asks Label PDF for it and returns the file', async () => {
    const f = fakeFetch(labelRoutes())
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const label = await p.getLabel('AWB9')
    expect(label.contentType).toBe('application/pdf')
    expect(Array.from(label.body)).toEqual(Array.from(pdf))
    expect(JSON.parse(f.calls[0]?.init?.body as string)).toEqual({ awb: 'AWB9' })
    expect(JSON.parse(f.calls[1]?.init?.body as string)).toEqual({ shipmentId: ['S9'] })
    expect(f.calls[1]?.init?.headers).toMatchObject({ 'rapidshyp-token': 'rs-test-key' })
    expect(f.calls[2]?.url.href).toBe('https://rapidshyp-public.s3.test/L9.pdf')
  })

  it('asks Label PDF as a GET when the POST is not routed', async () => {
    const f = fakeFetch(
      labelRoutes({
        '/rapidshyp/apis/v1/generate_label': (url, init) =>
          init?.method === 'POST'
            ? new Response('', { status: 405 })
            : json({
                status: true,
                labelData: [{ labelURL: `https://rapidshyp-public.s3.test/L9.pdf?${url.search}` }],
              }),
      }),
    )
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    await expect(p.getLabel('AWB9')).resolves.toMatchObject({ contentType: 'application/pdf' })
    const get = f.calls.find((c) => c.url.pathname.endsWith('/generate_label') && !c.init?.method)
    expect(get?.url.searchParams.get('shipmentId')).toBe('S9')
  })

  it('refuses when RapidShyp has no shipment, no label yet, or a file that is not a PDF', async () => {
    const none = fakeFetch(
      labelRoutes({
        '/rapidshyp/apis/v1/track_order': () => json({ success: false, records: [] }),
      }),
    )
    await expect(
      new RapidshypProvider({ ...config, fetchImpl: none.impl }).getLabel('AWB9'),
    ).rejects.toThrow(/did not find a shipment/)

    const noLabel = fakeFetch(
      labelRoutes({
        '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
      }),
    )
    await expect(
      new RapidshypProvider({
        ...config,
        fetchImpl: noLabel.impl,
        wait: async () => {},
      }).getLabel('AWB9'),
    ).rejects.toThrow(/no label/)

    const xml = fakeFetch(
      labelRoutes({ '/L9.pdf': () => new Response('<Error>AccessDenied</Error>') }),
    )
    await expect(
      new RapidshypProvider({ ...config, fetchImpl: xml.impl }).getLabel('AWB9'),
    ).rejects.toBeInstanceOf(CourierError)
  })

  it('books with no label link as a label asked for when printed', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/create_order': () =>
        json({ status: 'SUCCESS', order_id: '2471', shipment: [{ shipment_id: 'ship-1' }] }),
      '/rapidshyp/apis/v1/assign_awb': () => json({ status: 'SUCCESS', awb: 'BD-1' }),
      '/rapidshyp/apis/v1/schedule_pickup': () => json({ status: 'SUCCESS' }),
      '/rapidshyp/apis/v1/generate_label': () => json({ status: true, labelData: [] }),
    })
    const p = new RapidshypProvider({ ...config, fetchImpl: f.impl })
    const r = await p.createShipment({ ...sampleShipment, orderNumber: 2471, serviceId: 'BD' })
    expect(r.labelUrl).toBeUndefined()
    expect(r.labelViaProvider).toBe(true)
  })
})
