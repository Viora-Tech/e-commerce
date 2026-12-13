/**
 * Print label after a deallocate + rebook (order 2576, 12 Dec 2026): Track Order by the new AWB
 * also listed the deallocated shipment with an empty AWB, and the label was asked for that one.
 */
import { CourierError } from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import { RapidshypProvider } from '../src/rapidshyp'
import { shipmentForAwb } from '../src/track'

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: URL; body: Record<string, unknown> }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : {} })
    const route = Object.entries(routes).find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('not found', { status: 404 })
    return route(url, init)
  }
  return { impl, calls }
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

const config = {
  apiKey: 'rs-test-key',
  storeName: 'DEFAULT',
  pickupAddressName: 'Waimers Sonipat',
  originPincode: '131028',
}

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])
const NEW_AWB = '90768512612'
const ref = { waybill: NEW_AWB, providerRef: '2576-2' }
const oldShipment = { shipment_id: 'S-OLD', awb: '', shipment_status: 'DEALLOCATED' }
const newShipment = { shipment_id: 'S-NEW', awb: NEW_AWB, shipment_status: 'READY_TO_SHIP' }

/** generate_label answers only for the given shipment ids. */
const labelFor =
  (ids: string[]): Route =>
  (_url, init) => {
    const asked = (JSON.parse(init?.body as string) as { shipmentId: string[] }).shipmentId
    const hit = asked.find((id) => ids.includes(id))
    return json({
      status: true,
      labelData: hit ? [{ shipmentId: hit, labelURL: `https://rs.s3.test/${hit}.pdf` }] : [],
    })
  }

const pdfRoute: Route = () => new Response(pdf, { headers: { 'content-type': 'application/pdf' } })

describe('shipmentForAwb', () => {
  it('prefers the exact AWB over an empty-AWB shipment listed first', () => {
    expect(shipmentForAwb([oldShipment, newShipment], NEW_AWB)?.shipment_id).toBe('S-NEW')
  })

  it('prefers a live exact match over a cancelled one', () => {
    const cancelled = { ...newShipment, shipment_id: 'S-C', shipment_status: 'CANCELLED' }
    expect(shipmentForAwb([cancelled, newShipment], NEW_AWB)?.shipment_id).toBe('S-NEW')
  })

  it('takes an empty-AWB shipment only when it is the single live one', () => {
    const blank = { shipment_id: 'S-B', awb: '' }
    expect(shipmentForAwb([blank], NEW_AWB)?.shipment_id).toBe('S-B')
    expect(shipmentForAwb([blank, { shipment_id: 'S-B2' }], NEW_AWB)).toBeUndefined()
    expect(shipmentForAwb([oldShipment], NEW_AWB)).toBeUndefined()
  })
})

describe('RapidshypProvider getLabel after a rebook', () => {
  it('picks the new shipment when Track Order lists the deallocated one first', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({ success: true, records: [{ shipment_details: [oldShipment, newShipment] }] }),
      '/rapidshyp/apis/v1/generate_label': labelFor(['S-NEW']),
      '/S-NEW.pdf': pdfRoute,
    })
    const label = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).getLabel(
      NEW_AWB,
      ref,
    )
    expect(label.contentType).toBe('application/pdf')
    const asked = f.calls.find((c) => c.url.pathname.endsWith('/generate_label'))
    expect(asked?.body).toEqual({ shipmentId: ['S-NEW'] })
  })

  it('finds the label by RapidShyp order id when the AWB lookup shows only the old shipment', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': (_url, init) => {
        const body = JSON.parse(init?.body as string) as { awb?: string; orderId?: string }
        return body.orderId === '2576-2'
          ? json({ success: true, records: [{ shipment_details: [newShipment] }] })
          : json({ success: true, records: [{ shipment_details: [oldShipment] }] })
      },
      '/rapidshyp/apis/v1/generate_label': labelFor(['S-NEW']),
      '/S-NEW.pdf': pdfRoute,
    })
    const label = await new RapidshypProvider({ ...config, fetchImpl: f.impl }).getLabel(
      NEW_AWB,
      ref,
    )
    expect(Array.from(label.body)).toEqual(Array.from(pdf))
    const tracks = f.calls.filter((c) => c.url.pathname.endsWith('/track_order'))
    expect(tracks.map((c) => c.body)).toEqual([{ awb: NEW_AWB }, { orderId: '2576-2' }])
  })

  it('says to download the label from the panel when nothing gives one', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () =>
        json({ success: true, records: [{ shipment_details: [newShipment] }] }),
      '/rapidshyp/apis/v1/generate_label': labelFor([]),
    })
    const err = await new RapidshypProvider({ ...config, fetchImpl: f.impl, wait: async () => {} })
      .getLabel(NEW_AWB, ref)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CourierError)
    expect((err as CourierError).message).toBe(
      `RapidShyp gave no label for AWB ${NEW_AWB} yet (RapidShyp said: shipment S-NEW: status true, labelData [], fields status, labelData). Download it from the RapidShyp panel (order 2576-2) for now.`,
    )
  })

  it('names the order in the panel hint when no shipment is found at all', async () => {
    const f = fakeFetch({
      '/rapidshyp/apis/v1/track_order': () => json({ success: false, records: [] }),
    })
    await expect(
      new RapidshypProvider({ ...config, fetchImpl: f.impl }).getLabel(NEW_AWB, ref),
    ).rejects.toThrow(/did not find a shipment for AWB 90768512612\. .*order 2576-2/)
  })
})
