/** "Send to courier panel when booking fails" on RapidShyp, answered by a fake `fetch` only. */
import { CourierError } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { RapidshypProvider } from '../src/rapidshyp'

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

function fakeFetch(routes: Record<string, Route>) {
  const paths: string[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : '')
    paths.push(url.pathname)
    const route = Object.entries(routes).find(([path]) => url.pathname.startsWith(path))?.[1]
    if (!route) return new Response('not found', { status: 404 })
    return route(url, init)
  }
  return { impl, paths }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const refusingCourier = () =>
  fakeFetch({
    '/rapidshyp/apis/v1/create_order': () =>
      json({ status: 'SUCCESS', order_id: '2471', shipment: [{ shipmentId: 'ship-1' }] }),
    '/rapidshyp/apis/v1/assign_awb': () =>
      json({ status: false, remarks: 'Awb can not assign with this shipment id' }, 400),
    '/rapidshyp/apis/v1/cancel_order': () => json({ status: true, remarks: 'cancelled' }),
  })

const provider = (impl: typeof fetch) =>
  new RapidshypProvider({
    apiKey: 'rs-test-key',
    storeName: 'DEFAULT',
    pickupAddressName: 'Waimers Sonipat',
    originPincode: '131028',
    fetchImpl: impl,
  })

const chosen = { ...sampleShipment, orderNumber: 2471, serviceId: 'BD', serviceLabel: 'Blue Dart' }

describe('RapidShyp: send to the panel when booking fails', () => {
  it('leaves the refused order on RapidShyp and remembers its shipment', async () => {
    const f = refusingCourier()
    const err = (await provider(f.impl)
      .createShipment({ ...chosen, keepUnbookedOnFailure: true })
      .catch((e: unknown) => e)) as CourierError
    expect(err).toBeInstanceOf(CourierError)
    expect(err.held).toEqual({ externalOrderId: '2471', externalShipmentId: 'ship-1' })
    expect(err.message).toContain('Order 2471 is on RapidShyp, not booked')
    expect(f.paths.some((x) => x.endsWith('/cancel_order'))).toBe(false)
  })

  it('still cancels it when the setting is off', async () => {
    const f = refusingCourier()
    const err = (await provider(f.impl)
      .createShipment(chosen)
      .catch((e: unknown) => e)) as CourierError
    expect(err.held).toBeUndefined()
    expect(f.paths.some((x) => x.endsWith('/cancel_order'))).toBe(true)
  })
})
