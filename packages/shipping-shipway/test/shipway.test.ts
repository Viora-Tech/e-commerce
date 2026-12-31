/**
 * Shipway has NO test mode: every real call books a real parcel. Every test here answers from a
 * fake `fetch`; never give a provider the global fetch or real credentials.
 */
import { describeShippingProvider, sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { shipwayFactory } from '../src/factory'
import { mapShipwayStatus, readTracking } from '../src/mapping'
import { type ShipwayConfig, ShipwayProvider } from '../src/shipway'

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

/** A fetch that records every call and answers from a route table (longest path first). */
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: URL; init?: RequestInit | undefined }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    calls.push({ url, init })
    const route = Object.entries(routes)
      .sort(([a], [b]) => b.length - a.length)
      .find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('{"message":"Not found"}', { status: 404 })
    return route(url, init)
  }
  return { impl, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const bodyOf = (init?: RequestInit) => JSON.parse((init?.body as string) ?? '{}')
const headerOf = (init: RequestInit | undefined, name: string) =>
  (init?.headers as Record<string, string> | undefined)?.[name]

const config = {
  email: 'owner@example.com',
  licenseKey: 'test-license',
  warehouseId: '6430',
  originPincode: '131028',
  webhookSecret: 'hook-token',
  now: () => new Date('2026-12-18T08:30:00Z'),
}

const make = (routes: Record<string, Route>, extra: Partial<ShipwayConfig> = {}) => {
  const f = fakeFetch(routes)
  return { p: new ShipwayProvider({ ...config, ...extra, fetchImpl: f.impl }), calls: f.calls }
}

const rateQuery = {
  originPincode: '131028',
  destinationPincode: '560001',
  weightGrams: 750,
  declaredValuePaise: 349900,
  paymentMode: 'prepaid' as const,
}

describe('Shipway rates', () => {
  it('asks the rate card in kilograms with Basic auth and lists each carrier', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': () =>
        json({
          success: 'success',
          rate_card: [
            {
              carrier_id: 7377,
              courier_name: 'Shipway Bluedart Express (0.5kg)',
              delivery_charge: 50,
              rto_charge: 50,
              charged_weight: 1,
              zone: 1,
            },
            { carrier_id: 19339, courier_name: 'Shipway Delhivery (0.5kg)', delivery_charge: '0' },
          ],
        }),
    })
    const options = await p.quoteOptions(rateQuery)
    expect(options).toEqual([
      {
        serviceId: '7377',
        serviceLabel: 'Bluedart Express (0.5kg)',
        carrier: 'Bluedart Express (0.5kg)',
        pricePaise: 5900,
        minTransitDays: null,
        maxTransitDays: null,
        codAvailable: null,
        charges: [
          { kind: 'freight', pricePaise: 5000 },
          { kind: 'gst', pricePaise: 900 },
        ],
        chargeableWeightGrams: 1000,
      },
    ])
    const url = calls[0]?.url
    expect(url?.searchParams.get('fromPincode')).toBe('131028')
    expect(url?.searchParams.get('toPincode')).toBe('560001')
    expect(url?.searchParams.get('paymentType')).toBe('prepaid')
    expect(url?.searchParams.get('weight')).toBe('0.75')
    expect(url?.searchParams.has('cummulativePrice')).toBe(false)
    const expected = `Basic ${Buffer.from('owner@example.com:test-license').toString('base64')}`
    expect(headerOf(calls[0]?.init, 'Authorization')).toBe(expected)
  })

  it('sends the COD amount on a COD ask and marks its carriers as collecting cash', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': () =>
        json({ rate_card: [{ carrier_id: 1, courier_name: 'Xpressbees', delivery_charge: 80 }] }),
    })
    const [option] = await p.quoteOptions({ ...rateQuery, paymentMode: 'cod' })
    expect(option?.codAvailable).toBe(true)
    expect(calls[0]?.url.searchParams.get('paymentType')).toBe('cod')
    expect(calls[0]?.url.searchParams.get('cummulativePrice')).toBe('3499')
  })

  it('adds the COD fee and 18% GST on both, which the rate card leaves out', async () => {
    const row = {
      carrier_id: 79681,
      courier_name: 'Shadowfax',
      delivery_charge: 40,
      cod_charges: 39,
    }
    const { p } = make({ '/api/getshipwaycarrierrates': () => json({ rate_card: [row] }) })
    const [cod] = await p.quoteOptions({ ...rateQuery, paymentMode: 'cod' })
    // ₹40 + ₹39 = ₹79; GST 18% = ₹14.22.
    expect(cod?.pricePaise).toBe(9322)
    expect(cod?.charges).toEqual([
      { kind: 'freight', pricePaise: 4000 },
      { kind: 'cod', pricePaise: 3900 },
      { kind: 'gst', pricePaise: 1422 },
    ])
    const [prepaid] = await p.quoteOptions(rateQuery)
    expect(prepaid?.pricePaise).toBe(4720)
    expect(prepaid?.charges).toEqual([
      { kind: 'freight', pricePaise: 4000 },
      { kind: 'gst', pricePaise: 720 },
    ])
  })

  it('rounds the GST to the paisa, as on the owner\'s 6.55 kg parcel to Noida', async () => {
    const row = {
      carrier_id: 1,
      courier_name: 'Shipway Delhivery Surface (5kg)',
      delivery_charge: 260,
    }
    const { p } = make({ '/api/getshipwaycarrierrates': () => json({ rate_card: [row] }) })
    const [option] = await p.quoteOptions(rateQuery)
    // ₹260 + 18% (₹46.80) = ₹306.80. ₹12.35 → GST ₹2.223, rounded to ₹2.22.
    expect(option?.pricePaise).toBe(30680)
    const odd = { ...row, delivery_charge: '12.35' }
    const { p: q } = make({ '/api/getshipwaycarrierrates': () => json({ rate_card: [odd] }) })
    const [cheap] = await q.quoteOptions(rateQuery)
    expect(cheap?.charges).toEqual([
      { kind: 'freight', pricePaise: 1235 },
      { kind: 'gst', pricePaise: 222 },
    ])
    expect(cheap?.pricePaise).toBe(1457)
  })

  it("lists the merchant's own courier accounts once, and asks again after a failure", async () => {
    let fail = true
    const { p, calls } = make({
      '/api/getcarrier': () =>
        fail
          ? json({ message: 'down' }, 500)
          : json({
              message: [
                { id: '19339', name: 'Amazon Surface (0.5kg)', aggregator_carrier: true },
                {
                  id: '321568',
                  name: 'Delhivery',
                  carrier_title: 'Waimers Delhivery Surface',
                  aggregator_carrier: false,
                },
              ],
            }),
    })
    await expect(p.ownAccounts()).rejects.toThrow()
    fail = false
    const before = calls.length
    const [a, b] = await Promise.all([p.ownAccounts(), p.ownAccounts()])
    expect(a).toEqual([
      { serviceId: '321568', title: 'Waimers Delhivery Surface', courierName: 'Delhivery' },
    ])
    expect(b).toEqual(a)
    expect(calls.length - before).toBe(1)
  })

  it('shares one call between identical asks and gives the cheapest for quoteRate', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': () =>
        json({
          rate_card: [
            { carrier_id: 1, courier_name: 'A', delivery_charge: 90 },
            { carrier_id: 2, courier_name: 'B', delivery_charge: 60 },
          ],
        }),
    })
    const [a, b] = await Promise.all([p.quoteRate(rateQuery), p.quoteRate(rateQuery)])
    expect(a?.pricePaise).toBe(7080)
    expect(b?.pricePaise).toBe(7080)
    expect(calls).toHaveLength(1)
  })

  it('answers an empty rate card with no options', async () => {
    const { p } = make({ '/api/getshipwaycarrierrates': () => json({ success: 'success' }) })
    expect(await p.quoteOptions(rateQuery)).toEqual([])
    expect(await p.quoteRate(rateQuery)).toBeNull()
  })

  it('uses the decimal-kg answer and asks once when Shipway takes it', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': () =>
        json({ success: 'success', rate_card: [{ carrier_id: 1, delivery_charge: 45 }] }),
    })
    const [option] = await p.quoteOptions({ ...rateQuery, weightGrams: 350 })
    expect(option?.pricePaise).toBe(5310)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url.searchParams.get('weight')).toBe('0.35')
  })

  it('retries once with whole kilograms rounded up when the decimal ask fails', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': (url) =>
        url.searchParams.get('weight') === '2'
          ? json({ success: 'success', rate_card: [{ carrier_id: 1, delivery_charge: 120 }] })
          : json({ success: false, message: 'Weight must be an integer' }),
    })
    const query = { ...rateQuery, weightGrams: 1350 }
    const [a, b] = await Promise.all([p.quoteOptions(query), p.quoteOptions(query)])
    expect(a[0]?.pricePaise).toBe(14160)
    expect(b[0]?.pricePaise).toBe(14160)
    expect(calls.map((c) => c.url.searchParams.get('weight'))).toEqual(['1.35', '2'])
  })

  it('retries with 1 kg when the decimal ask is refused outright', async () => {
    const { p, calls } = make({
      '/api/getshipwaycarrierrates': (url) =>
        url.searchParams.get('weight') === '1'
          ? json({ rate_card: [{ carrier_id: 1, delivery_charge: 60 }] })
          : json({ message: 'Invalid weight' }, 400),
    })
    const [option] = await p.quoteOptions({ ...rateQuery, weightGrams: 350 })
    expect(option?.pricePaise).toBe(7080)
    expect(calls.map((c) => c.url.searchParams.get('weight'))).toEqual(['0.35', '1'])
  })
})

describe('Shipway serviceability', () => {
  it('reads COD and prepaid from the carriers serving the PIN', async () => {
    const { p, calls } = make({
      '/api/pincodeserviceable': () =>
        json({
          success: 1,
          message: [
            { carrier_id: '345', payment_type: 'C' },
            { carrier_id: '345', payment_type: 'P' },
          ],
        }),
    })
    const r = await p.checkServiceability({ originPincode: '131028', destinationPincode: '560001' })
    expect(r).toMatchObject({ serviceable: true, codAvailable: true, prepaidAvailable: true })
    expect(calls[0]?.url.searchParams.get('pincode')).toBe('560001')
  })

  it('reads the "No Carrier found" sentence as not serviceable', async () => {
    const { p } = make({
      '/api/pincodeserviceable': () =>
        json({ success: 1, message: 'No Carrier found for pincode serviceability' }),
    })
    const r = await p.checkServiceability({ originPincode: '131028', destinationPincode: '999999' })
    expect(r).toMatchObject({ serviceable: false, codAvailable: false, prepaidAvailable: false })
  })
})

const booked = {
  success: true,
  message: 'Order has been added successfully.',
  awb_response: {
    success: true,
    message: 'AWB No. assigned Successfully',
    AWB: '1333110020164',
    carrier_id: '3411',
    shipping_url: 'https://app.shipway.com/shipping_labels/abc_thermal.pdf',
  },
}

describe('Shipway booking', () => {
  it('books with the picked carrier, grams, the warehouse and our order number', async () => {
    const { p, calls } = make({ '/api/v2orders': () => json(booked, 201) })
    const r = await p.createShipment({
      ...sampleShipment,
      orderNumber: 2471,
      serviceId: '3411',
      weightGrams: 1470,
      dimensionsCm: { length: 20.4, width: 15, height: 10 },
      lines: [{ title: 'Mousepad', quantity: 2, unitPricePaise: 199900, sku: 'MP-1' }],
    })
    expect(r).toEqual({
      waybill: '1333110020164',
      providerRef: '2471',
      labelUrl: 'https://app.shipway.com/shipping_labels/abc_thermal.pdf',
      bookedService: { id: '3411' },
    })
    const body = bodyOf(calls[0]?.init)
    expect(body).toMatchObject({
      order_id: '2471',
      carrier_id: 3411,
      warehouse_id: '6430',
      return_warehouse_id: '6430',
      payment_type: 'P',
      order_weight: '1470',
      order_total: '1999.00',
      box_length: '20',
      shipping_firstname: 'Asha',
      shipping_lastname: 'Verma',
      shipping_phone: '9999999999',
      shipping_zipcode: '560001',
      order_date: '2026-12-18 14:00:00',
    })
    expect(body.products).toEqual([
      {
        product: 'Mousepad',
        price: '1999.00',
        product_code: 'MP-1',
        product_quantity: '2',
        discount: '0',
      },
    ])
  })

  it('leaves carrier_id empty so Shipway picks, and sends the COD amount', async () => {
    const { p, calls } = make({ '/api/v2orders': () => json(booked, 201) })
    await p.createShipment({ ...sampleShipment, paymentMode: 'cod', codAmountPaise: 149900 })
    const body = bodyOf(calls[0]?.init)
    expect(body.carrier_id).toBe('')
    expect(body.payment_type).toBe('C')
    expect(body.order_total).toBe('1499.00')
  })

  it('moves to the next order id when Shipway already holds one', async () => {
    let n = 0
    const { p, calls } = make({
      '/api/v2orders': () => {
        n += 1
        return n === 1
          ? json({ success: false, message: 'Order has been created already.' })
          : json(booked, 201)
      },
    })
    const r = await p.createShipment({ ...sampleShipment, orderNumber: 2471 })
    expect(bodyOf(calls[1]?.init).order_id).toBe('2471-1')
    expect(r.providerRef).toBe('2471-1')
    expect(r.bookingNote).toContain('2471-1')
  })

  it("moves to the next order id when Shipway only 'updated' an order it already had", async () => {
    let n = 0
    const { p, calls } = make({
      '/api/v2orders': () => {
        n += 1
        return n === 1
          ? json({
              success: true,
              message: 'Order has been updated successfully.',
              awb_response: { success: false, error: ['Delhivery (carrier_id 7442) '] },
            })
          : json(booked, 201)
      },
    })
    const r = await p.createShipment({ ...sampleShipment, orderNumber: 2631 })
    expect(bodyOf(calls[1]?.init).order_id).toBe('2631-1')
    expect(r.providerRef).toBe('2631-1')
  })

  it('keeps an order Shipway made without an AWB and gives its reason and answer', async () => {
    const { p, calls } = make({
      '/api/v2orders': () =>
        json({
          success: true,
          message: 'Order has been added successfully.',
          awb_response: { success: false, message: 'Insufficient wallet balance' },
        }),
      '/api/Cancelorders/': () => json([{ order_id: '1', success: true }]),
    })
    const err = await p.createShipment(sampleShipment).catch((e: Error) => e)
    expect(err).toMatchObject({ kind: 'rejected' })
    expect((err as Error).message).toContain(
      'Shipway did not book the parcel: Insufficient wallet balance The order is in Shipway as',
    )
    expect((err as Error).message).toContain('Shipway answered: {')
    expect(calls).toHaveLength(1)
  })

  it("reads Shipway's words from awb_response.error when it has no message", async () => {
    const { p, calls } = make({
      '/api/v2orders': () =>
        json({
          success: true,
          message: 'Order has been added successfully.',
          awb_response: { success: false, error: ['Pincode not serviceable'] },
        }),
    })
    const err = await p.createShipment(sampleShipment).catch((e: Error) => e)
    expect((err as Error).message).toContain('did not book the parcel: Pincode not serviceable')
    expect((err as Error).message).toContain('"awb_response"')
    expect(calls).toHaveLength(1)
  })

  it('keeps the order in Shipway and says no courier was assigned when awb_response is missing', async () => {
    const { p, calls } = make({
      '/api/v2orders': () => json({ success: true, message: 'Order has been added successfully.' }),
      '/api/Cancelorders/': () => json([{ order_id: '1', success: true }]),
    })
    const err = await p.createShipment(sampleShipment).catch((e: Error) => e)
    expect(err).toMatchObject({ kind: 'rejected' })
    expect((err as Error).message).toContain('did not assign a courier')
    expect((err as Error).message).toContain('The order is in Shipway as')
    expect(calls).toHaveLength(1)
  })

  it('refuses with the docs-style message on a bad warehouse, without cancelling', async () => {
    const { p, calls } = make({
      '/api/v2orders': () =>
        json({
          success: false,
          message: 'warehouse_id not exists., return_warehouse_id not exists.',
        }),
    })
    await expect(p.createShipment(sampleShipment)).rejects.toMatchObject({ kind: 'rejected' })
    expect(calls).toHaveLength(1)
  })
})

describe('Shipway cancel', () => {
  it('cancels by the stored AWB, then the order', async () => {
    const { p, calls } = make({
      '/api/Cancel/': () =>
        json({ success: true, error: false, shipment_success_tracking_numbers: '81126908074' }),
      '/api/Cancelorders/': () => json([]),
    })
    await p.cancel('2471', { waybill: '81126908074', providerRef: '2471' })
    expect(bodyOf(calls[0]?.init)).toEqual({ awb_number: ['81126908074'] })
    expect(bodyOf(calls[1]?.init)).toEqual({ order_ids: ['2471'] })
  })

  it("passes Shipway's refusal on", async () => {
    const { p } = make({
      '/api/Cancel/': () =>
        json({
          error: true,
          success: false,
          message: 'Please select processing, manifested orders to unassign them.',
        }),
    })
    await expect(p.cancel('81126908074')).rejects.toMatchObject({
      kind: 'rejected',
      reason: 'Please select processing, manifested orders to unassign them.',
    })
  })
})

const trackingRow = {
  awb: 366193892564,
  tracking_details: {
    shipment_status: 'INT',
    shipment_details: [{ courier_id: '19339', order_id: '2471', current_status: 'In Transit' }],
    track_url: 'https://storename.shipway.com/t/366193892564',
    tracking_history: [
      { status: 'In Transit', location: 'Delhi Hub', timestamp: '2026-12-18 10:00:00' },
      { status: 'Shipment Booked', location: 'Sonipat', timestamp: '2026-12-17 18:00:00' },
    ],
  },
}

describe('Shipway tracking', () => {
  it('reads status, scans oldest first in India time, and the tracking link', async () => {
    const { p, calls } = make({ '/api/tracking': () => json([trackingRow]) })
    const t = await p.track('366193892564')
    expect(t.status).toBe('in_transit')
    expect(t.trackingUrl).toBe('https://storename.shipway.com/t/366193892564')
    expect(t.events.map((e) => [e.at, e.status])).toEqual([
      ['2026-12-17T12:30:00.000Z', 'created'],
      ['2026-12-18T04:30:00.000Z', 'in_transit'],
    ])
    expect(calls[0]?.url.searchParams.get('tracking_history')).toBe('1')
  })

  it('asks many AWBs in one call and gives null for one Shipway does not know', async () => {
    const { p, calls } = make({
      '/api/tracking': () => json([trackingRow, { awb: 'NOPE1', error: 'AWB not found' }]),
    })
    const map = await p.trackMany(['366193892564', 'NOPE1'])
    expect(map.get('366193892564')?.status).toBe('in_transit')
    expect(map.get('NOPE1')).toBeNull()
    expect(calls[0]?.url.searchParams.get('awb_numbers')).toBe('366193892564,NOPE1')
  })

  it('throws for an AWB Shipway has no record of', async () => {
    const { p } = make({ '/api/tracking': () => json([{ awb: 'X', error: 'AWB not found' }]) })
    await expect(p.track('X')).rejects.toMatchObject({ kind: 'bad_response' })
  })

  it('maps status codes without guessing a terminal state', () => {
    expect(mapShipwayStatus('DEL')).toBe('delivered')
    expect(mapShipwayStatus('OFD')).toBe('out_for_delivery')
    expect(mapShipwayStatus('OOD')).toBe('out_for_delivery')
    expect(mapShipwayStatus('RTD')).toBe('rto')
    expect(mapShipwayStatus('CAN')).toBe('cancelled')
    expect(mapShipwayStatus('PCAN')).toBe('created')
    expect(mapShipwayStatus('SCH')).toBe('created')
    expect(mapShipwayStatus('UND')).toBe('in_transit')
    expect(mapShipwayStatus('SOMETHING NEW')).toBe('in_transit')
    const scans = readTracking({
      awb: 'X',
      tracking_details: {
        shipment_status: 'UND',
        tracking_history: [
          { status: 'Undelivered - customer not available', timestamp: '2026-12-18 10:00:00' },
          { status: 'Delivered to consignee', timestamp: '2026-12-18 12:00:00' },
        ],
      },
    })?.events.map((e) => e.status)
    expect(scans).toEqual(['in_transit', 'delivered'])
    expect(readTracking({ awb: 'X', error: 'AWB not found' })).toBeNull()
  })

  it('reads PKP as picked up, and an unknown code by its newest scan', () => {
    expect(mapShipwayStatus('PKP')).toBe('picked_up')
    expect(mapShipwayStatus('INT')).toBe('in_transit')
    const unknown = readTracking({
      awb: 'X',
      tracking_details: {
        shipment_status: 'XYZ',
        tracking_history: [
          { status: 'Shipment booked', timestamp: '2026-12-23 11:00:00' },
          { status: 'Shipment picked up', timestamp: '2026-12-23 15:00:00' },
        ],
      },
    })
    expect(unknown?.status).toBe('picked_up')
  })

  it('reads statuses sent as words, like "Shipment Booked" (#2668)', () => {
    expect(mapShipwayStatus('Shipment Booked')).toBe('created')
    expect(mapShipwayStatus('Pickup Scheduled')).toBe('created')
    expect(mapShipwayStatus('Pickup Cancelled')).toBe('created')
    expect(mapShipwayStatus('In Transit')).toBe('in_transit')
    expect(mapShipwayStatus('Out For Delivery')).toBe('out_for_delivery')
    expect(mapShipwayStatus('Delivered')).toBe('delivered')
    expect(mapShipwayStatus('Shipment Delivered')).toBe('delivered')
    expect(mapShipwayStatus('RTO Delivered')).toBe('rto')
    const booked = readTracking({
      awb: 'X',
      tracking_details: {
        shipment_status: 'Shipment Booked',
        tracking_history: [{ status: 'In transit', timestamp: '2026-12-31 10:00:00' }],
      },
    })
    expect(booked?.status).toBe('created')
  })

  it('keeps an unknown code with no scans as booked, not in transit (#2668)', () => {
    const none = readTracking({
      awb: 'X',
      tracking_details: { shipment_status: 'XYZ', tracking_history: [] },
    })
    expect(none?.status).toBe('created')
    expect(none?.events).toEqual([])
  })
})

const webhookBody = JSON.stringify({
  awbno: '12345678901234',
  current_status: 'DEL',
  status_time: '2025-01-04 15:00:00',
})

describe('Shipway webhook', () => {
  it('takes the AWB when the URL token matches', async () => {
    const { p } = make({})
    const notices = await p.parseWebhook({
      rawBody: webhookBody,
      headers: {},
      query: { token: 'hook-token' },
    })
    expect(notices).toEqual([
      { waybill: '12345678901234', eventId: '12345678901234:DEL:2025-01-04 15:00:00' },
    ])
  })

  it('refuses a wrong or missing token, and every call without a configured token', async () => {
    const { p } = make({})
    await expect(
      p.parseWebhook({ rawBody: webhookBody, headers: {}, query: { token: 'nope' } }),
    ).rejects.toMatchObject({ kind: 'auth' })
    await expect(p.parseWebhook({ rawBody: webhookBody, headers: {} })).rejects.toMatchObject({
      kind: 'auth',
    })
    const bare = make({}, { webhookSecret: '' }).p
    await expect(
      bare.parseWebhook({ rawBody: webhookBody, headers: {}, query: { token: '' } }),
    ).rejects.toMatchObject({ kind: 'auth' })
  })

  it('also takes the token from an x-webhook-token header', async () => {
    const { p } = make({})
    const notices = await p.parseWebhook({
      rawBody: webhookBody,
      headers: { 'x-webhook-token': 'hook-token' },
    })
    expect(notices).toHaveLength(1)
  })
})

describe('Shipway pickup', () => {
  it('manifests, then books one pickup per carrier and payment type', async () => {
    const { p, calls } = make({
      '/api/tracking': () =>
        json([
          {
            awb: 'A1',
            tracking_details: { shipment_details: [{ courier_id: '7', order_id: 'o1' }] },
          },
          {
            awb: 'A2',
            tracking_details: { shipment_details: [{ courier_id: '7', order_id: 'o2' }] },
          },
          {
            awb: 'A3',
            tracking_details: { shipment_details: [{ courier_id: '9', order_id: 'o3' }] },
          },
        ]),
      '/api/Createmanifest/': () => json({ status: true, 'manifest ids': '685798' }),
      '/api/getorders': (url) =>
        json({
          success: 1,
          message: [
            { payment_method: url.searchParams.get('orderid') === 'o2' ? 'COD' : 'Pre Paid' },
          ],
        }),
      '/api/createpickup/': () => json({ success: 1, error: 0, pickup_id: 'PK1' }),
    })
    const r = await p.schedulePickup({
      pickupLocationName: '',
      date: '2026-12-19',
      timeFrom: '14:30',
      expectedPackageCount: 3,
      parcels: [
        { waybill: 'A1', providerRef: 'o1' },
        { waybill: 'A2', providerRef: 'o2' },
        { waybill: 'A3', providerRef: 'o3' },
      ],
    })
    expect(r.providerPickupId).toBe('PK1, PK1, PK1')
    expect(bodyOf(calls.find((c) => c.url.pathname === '/api/Createmanifest/')?.init)).toEqual({
      order_ids: ['o1', 'o2', 'o3'],
    })
    const pickups = calls.filter((c) => c.url.pathname === '/api/createpickup/')
    expect(pickups.map((c) => bodyOf(c.init))).toEqual([
      expect.objectContaining({ carrier_id: '7', payment_type: 'P', order_ids: ['o1'] }),
      expect.objectContaining({ carrier_id: '7', payment_type: 'C', order_ids: ['o2'] }),
      expect.objectContaining({
        carrier_id: '9',
        payment_type: 'P',
        order_ids: ['o3'],
        pickup_date: '2026-12-19',
        pickup_time: '14:30',
        office_close_time: '18:00',
        warehouse_id: '6430',
      }),
    ])
  })

  it("throws Shipway's message when every pickup is refused", async () => {
    const { p } = make({
      '/api/tracking': () =>
        json([{ awb: 'A1', tracking_details: { shipment_details: [{ courier_id: '7' }] } }]),
      '/api/Createmanifest/': () => json({ status: false }),
      '/api/getorders': () => json({ message: 'No order found' }),
      '/api/createpickup/': () =>
        json({ success: '', error: 1, message: 'Order Ids may be not found' }),
    })
    await expect(
      p.schedulePickup({
        pickupLocationName: '',
        date: '2026-12-19',
        timeFrom: '14:30',
        expectedPackageCount: 1,
        parcels: [{ waybill: 'A1', providerRef: 'o1' }],
      }),
    ).rejects.toMatchObject({ kind: 'rejected', reason: 'Order Ids may be not found' })
  })

  it('treats a pickup Shipway assigns by itself as done', async () => {
    const { p } = make({
      '/api/tracking': () =>
        json([{ awb: 'A1', tracking_details: { shipment_details: [{ courier_id: '7' }] } }]),
      '/api/Createmanifest/': () => json({ status: false }),
      '/api/getorders': () => json({ message: 'No order found' }),
      '/api/createpickup/': () =>
        json({
          success: '',
          error: 1,
          message:
            "Shipway didn't Create Pickup for requested carrier, please contact administrator.",
        }),
    })
    const r = await p.schedulePickup({
      pickupLocationName: '',
      date: '2026-12-19',
      timeFrom: '14:30',
      expectedPackageCount: 1,
      parcels: [{ waybill: 'A1', providerRef: 'o1' }],
    })
    expect(r.providerPickupId).toBe('Assigned by Shipway automatically')
  })
})

const returnInput = {
  returnId: 'ret-1',
  reference: 'R-12-1044',
  orderNumber: 1044,
  from: sampleShipment.to,
  to: sampleShipment.from,
  lines: sampleShipment.lines,
  valuePaise: 199900,
  weightGrams: 500,
}

describe('Shipway returns', () => {
  it("uses Shipway's Others reason, the return warehouse, and returns the reverse AWB", async () => {
    const { p, calls } = make(
      {
        '/api/Getreturnreasons': () =>
          json({
            success: 1,
            message: [
              { id: '17053', reason: 'Received wrong item' },
              { id: '29496', reason: 'Others' },
            ],
          }),
        '/api/Createreturns': () =>
          json(
            {
              success: 1,
              create_return_response: { success: 1, rma_no: '70694.R-12-1044-R' },
              awb_response: { success: 1, AWB: '241404214500006' },
            },
            201,
          ),
      },
      {},
    )
    const r = await p.createReturnPickup(returnInput)
    expect(r).toEqual({ waybill: '241404214500006', providerRef: '70694.R-12-1044-R' })
    const body = bodyOf(calls.find((c) => c.url.pathname === '/api/Createreturns')?.init)
    expect(body).toMatchObject({
      order_id: 'R-12-1044',
      return_order_status: 'R',
      return_reason_id: '29496',
      return_warehouse_id: '6430',
      shipping_zipcode: '560001',
      order_weight: '500',
    })
    expect(body.products[0]).toMatchObject({ amount: '1', return_reason_id: '29496' })
  })

  const returnRoutes = (paymentMethod: string) => ({
    '/api/getorders': () => json({ success: 1, message: [{ payment_method: paymentMethod }] }),
    '/api/Createreturns': () =>
      json({ success: 1, create_return_response: { rma_no: '1.R-R' }, awb_response: { AWB: '9' } }),
  })

  it('refunds a prepaid order to the original payment method (6)', async () => {
    const { p, calls } = make(returnRoutes('Prepaid'), { returnReasonId: '5' })
    await p.createReturnPickup(returnInput)
    expect(calls[0]?.url.searchParams.get('orderid')).toBe('1044')
    const body = bodyOf(calls.find((c) => c.url.pathname === '/api/Createreturns')?.init)
    expect(body).toMatchObject({ refund_payment_id: '6', payment_type: 'P', transfer_details: {} })
  })

  it('refunds a COD order as store credits (5)', async () => {
    const { p, calls } = make(returnRoutes('COD'), { returnReasonId: '5' })
    await p.createReturnPickup(returnInput)
    const body = bodyOf(calls.find((c) => c.url.pathname === '/api/Createreturns')?.init)
    expect(body).toMatchObject({ refund_payment_id: '5', payment_type: 'C' })
  })

  it('says to turn on reverse auto-assignment when the return got no AWB', async () => {
    const { p } = make(
      {
        '/api/Createreturns': () =>
          json({ success: 1, create_return_response: { success: 1, rma_no: '1.R-R' } }),
      },
      { returnReasonId: '5' },
    )
    await expect(p.createReturnPickup(returnInput)).rejects.toThrow(/reverse auto-assignment/)
  })
})

describe('Shipway connection', () => {
  it('lists warehouses by id for the Connect page', async () => {
    const { p } = make({
      '/api/getwarehouses': () =>
        json({
          success: 1,
          message: {
            '6430': { warehouse_id: '6430', title: 'Main', city: 'Sonipat', pincode: '131028' },
          },
        }),
    })
    expect(await p.listPickupLocations()).toEqual([
      { name: '6430', city: 'Main, Sonipat', pincode: '131028' },
    ])
  })

  it('reports a rejected key in plain words', async () => {
    const { p } = make({ '/api/pincodeserviceable': () => new Response('{}', { status: 401 }) })
    const r = await p.verifyCredentials()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('License Key')
  })

  it('validates the settings', () => {
    expect(shipwayFactory.validateConfig({})).toEqual({
      ok: false,
      errors: [
        'a valid Shipway email is required',
        'License Key is required',
        'pickup warehouse ID must be a number',
        'origin PIN code must be 6 digits',
      ],
    })
    const ok = shipwayFactory.validateConfig({
      email: ' owner@example.com ',
      licenseKey: 'k',
      warehouseId: '6430',
      originPincode: '131028',
    })
    expect(ok).toMatchObject({
      ok: true,
      config: { email: 'owner@example.com', warehouseId: '6430' },
    })
    expect(
      shipwayFactory.validateConfig({
        email: 'a@b.co',
        licenseKey: 'k',
        warehouseId: '1',
        originPincode: '131028',
        baseUrl: 'https://evil.example.com',
      }).ok,
    ).toBe(false)
  })
})

describeShippingProvider('shipway (offline)', {
  create: () =>
    new ShipwayProvider({
      ...config,
      fetchImpl: async () => {
        throw new TypeError('network down')
      },
    }),
})
