/**
 * RapidShyp tracking with its real scan fields, the "no record" signal, and an AWB that
 * schedule_pickup re-assigns (28 Nov 2026: scans showed 1 Jan 1970; order #2503 got a new AWB).
 */
import { courierHasNoRecord } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { scheduleRapidshypPickups } from '../src/pickup'
import { RapidshypProvider } from '../src/rapidshyp'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

/** A fetch answering by the path's last part; it records the paths asked. */
function fakeFetch(routes: Record<string, () => Response>) {
  const paths: string[] = []
  const impl: typeof fetch = async (input) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    const last = url.pathname.split('/').pop() ?? ''
    paths.push(last)
    const route = routes[last]
    return route ? route() : new Response('not found', { status: 404 })
  }
  return { impl, paths }
}

const config = {
  apiKey: 'rs-test-key',
  storeName: 'DEFAULT',
  pickupAddressName: 'Waimers Sonipat',
  originPincode: '131028',
}

/** Track Order's answer shaped like RapidShyp's docs sample, with real-looking scans. */
const trackAnswer = {
  success: true,
  msg: 'success',
  records: [
    {
      seller_order_id: '2503',
      creation_date: '27-11-2026 18:56:14',
      shipment_details: [
        {
          shipment_id: 'S2503',
          shipment_creation_date: '27-11-2026 18:56:31',
          shipment_status: 'IN TRANSIT',
          awb: '77120938455',
          courier_name: 'Blue Dart',
          awb_assigned_date: '27-11-2026 19:02:10',
          current_courier_edd: '01-12-2026',
          current_tracking_status_code: 'INT',
          current_tracking_status_desc: 'In Transit',
          current_status_date: '28-11-2026 09:18:04',
          track_scans: [
            {
              scan: 'Shipment In Transit',
              scan_datetime: '28-11-2026 09:18:04',
              scan_location: 'DEL_HUB',
              rapidshyp_status_code: 'INT',
            },
            {
              scan: 'Order registered',
              scan_datetime: '27-11-2026 20:12:48',
              scan_location: 'HR_SNP',
              rapidshyp_status_code: 'SCB',
            },
            {
              scan: 'Shipment picked up',
              scan_datetime: '28-11-2026 14:05:00',
              scan_location: 'HR_SNP',
              rapidshyp_status_code: 'PUC',
            },
            { scan: 'Bad row', scan_datetime: '', rapidshyp_status_code: 'INT' },
          ],
        },
      ],
    },
  ],
}

describe('RapidShyp track with its real scan fields', () => {
  it('reads scan_datetime as India time, scan as the words, scan_location as the place', async () => {
    const f = fakeFetch({ track_order: () => json(trackAnswer) })
    const t = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).track('77120938455')
    expect(t.status).toBe('in_transit')
    expect(t.events).toEqual([
      {
        at: '2026-11-27T14:42:48.000Z',
        status: 'created',
        description: 'Order registered',
        location: 'HR_SNP',
      },
      {
        at: '2026-11-28T03:48:04.000Z',
        status: 'in_transit',
        description: 'Shipment In Transit',
        location: 'DEL_HUB',
      },
      {
        at: '2026-11-28T08:35:00.000Z',
        status: 'picked_up',
        description: 'Shipment picked up',
        location: 'HR_SNP',
      },
    ])
    expect(t.events.some((e) => e.at.startsWith('1970'))).toBe(false)
    expect(t.expectedDate).toBe('2026-12-01')
  })

  it('never dates an event 1970: with no readable scan, the current status and its date stand', async () => {
    const answer = structuredClone(trackAnswer)
    const detail = answer.records[0]?.shipment_details[0]
    if (detail)
      detail.track_scans = [{ scan: 'x', scan_datetime: 'soon', rapidshyp_status_code: 'INT' }]
    const f = fakeFetch({ track_order: () => json(answer) })
    const t = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).track('77120938455')
    expect(t.events).toEqual([
      { at: '2026-11-28T03:48:04.000Z', status: 'in_transit', description: 'In Transit' },
    ])
  })

  it('says "no record" in the shared way when RapidShyp does not know the AWB', async () => {
    const f = fakeFetch({
      track_order: () => json({ success: false, msg: 'No data', records: [] }),
    })
    const err = await new RapidshypProvider({ ...config, fetchImpl: f.impl })
      .track('NOPE1')
      .catch((e: unknown) => e)
    expect(courierHasNoRecord(err)).toBe(true)
    expect(courierHasNoRecord(new Error('RapidShyp has no record of this AWB.'))).toBe(false)
  })
})

describe('RapidShyp schedule_pickup re-assigns the AWB (#2503)', () => {
  it('books on the AWB schedule_pickup answers, and says which one it replaced', async () => {
    const f = fakeFetch({
      create_order: () =>
        json({ status: 'SUCCESS', order_id: '2503', shipment: [{ shipment_id: 'S2503' }] }),
      assign_awb: () => json({ status: 'SUCCESS', awb: 'OLD-1', courier_code: 'BD' }),
      schedule_pickup: () => json({ status: 'SUCCESS', awb: 'NEW-2', shipmentId: 'S2503' }),
      generate_label: () =>
        json({
          status: true,
          labelData: [{ shipmentId: 'S2503', labelURL: 'https://l/2503.pdf' }],
        }),
    })
    const r = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment({
      ...sampleShipment,
      orderNumber: 2503,
      serviceId: 'BD',
      serviceLabel: 'Blue Dart Air',
    })
    expect(r.waybill).toBe('NEW-2')
    expect(r.awbChangedFrom).toBe('OLD-1')
    expect(r.pickupScheduled).toBe(true)
  })

  it('keeps the assigned AWB when schedule_pickup answers the same one, or refuses', async () => {
    for (const pickup of [
      { status: 'SUCCESS', awb: 'OLD-1' },
      { status: 'FAILED', awb: 'NEW-2' },
    ]) {
      const f = fakeFetch({
        create_order: () =>
          json({ status: 'SUCCESS', order_id: '2503', shipment: [{ shipment_id: 'S2503' }] }),
        assign_awb: () => json({ status: 'SUCCESS', awb: 'OLD-1', courier_code: 'BD' }),
        schedule_pickup: () => json(pickup),
        generate_label: () => json({ status: true, labelData: [] }),
      })
      const r = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).createShipment({
        ...sampleShipment,
        orderNumber: 2503,
        serviceId: 'BD',
      })
      expect(r.waybill).toBe('OLD-1')
      expect(r.awbChangedFrom).toBeUndefined()
    }
  })

  it('Create pickup reports each parcel RapidShyp moved to a new AWB', async () => {
    const r = await scheduleRapidshypPickups(
      {
        provider: 'rapidshyp',
        shipmentIdOf: async (awb) => `S-${awb}`,
        schedulePickup: async (_id, awb) =>
          awb === 'A1' ? { status: 'SUCCESS', awb: 'B1' } : { status: 'SUCCESS', awb },
      },
      {
        parcels: [
          { waybill: 'A1', providerRef: null },
          { waybill: 'A2', providerRef: null },
        ],
      },
    )
    expect(r.awbChanges).toEqual([{ from: 'A1', to: 'B1' }])
    expect(r.providerPickupId).toBe('B1, A2')
  })
})
