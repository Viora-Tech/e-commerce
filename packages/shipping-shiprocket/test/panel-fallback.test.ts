/** "Send to courier panel when booking fails" on Shiprocket, answered by a fake `fetch` only. */
import { CourierError } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { ShiprocketProvider } from '../src/shiprocket'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Shiprocket that makes the order, then turns the AWB down with `assign`. */
function refusingShiprocket(assign: () => Response) {
  const paths: string[] = []
  const impl: typeof fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : '')
    paths.push(url.pathname)
    if (url.pathname.endsWith('/auth/login')) return json({ token: 'tok123' })
    if (url.pathname.endsWith('/orders/create/adhoc')) {
      return json({ order_id: 881001, shipment_id: 772001, status: 'NEW' })
    }
    if (url.pathname.endsWith('/courier/assign/awb')) return assign()
    return new Response('not found', { status: 404 })
  }
  const p = new ShiprocketProvider({
    email: 'api-user@waimers.example',
    password: 'secret',
    pickupLocationName: 'Waimers Sonipat',
    originPincode: '131028',
    fetchImpl: impl,
  })
  return { p, paths }
}

const caught = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as CourierError)

describe('Shiprocket: send to the panel when booking fails', () => {
  it('remembers the order it made when the AWB is refused', async () => {
    const { p } = refusingShiprocket(() => json({ message: 'Courier not serviceable' }))
    const err = await caught(p.createShipment({ ...sampleShipment, keepUnbookedOnFailure: true }))
    expect(err).toBeInstanceOf(CourierError)
    expect(err?.held).toEqual({ externalOrderId: '881001', externalShipmentId: '772001' })
  })

  it('remembers it too when Shiprocket refuses with a 4xx', async () => {
    const { p } = refusingShiprocket(() => json({ message: 'Wallet balance is low' }, 400))
    const err = await caught(p.createShipment({ ...sampleShipment, keepUnbookedOnFailure: true }))
    expect(err?.held).toEqual({ externalOrderId: '881001', externalShipmentId: '772001' })
    expect(err?.message).toContain('Wallet balance is low')
  })

  it('remembers nothing when Shiprocket did not answer, or the setting is off', async () => {
    const down = refusingShiprocket(() => json({ message: 'upstream' }, 502))
    const outage = await caught(
      down.p.createShipment({ ...sampleShipment, keepUnbookedOnFailure: true }),
    )
    expect(outage?.held).toBeUndefined()
    const off = refusingShiprocket(() => json({ message: 'Courier not serviceable' }))
    expect((await caught(off.p.createShipment(sampleShipment)))?.held).toBeUndefined()
  })

  it('books the remembered order next time, without making a second one', async () => {
    const { p, paths } = refusingShiprocket(() => json({ message: 'Courier not serviceable' }))
    const err = await caught(
      p.createShipment({
        ...sampleShipment,
        keepUnbookedOnFailure: true,
        pushed: { externalOrderId: '881001', externalShipmentId: '772001' },
      }),
    )
    expect(paths.some((x) => x.endsWith('/orders/create/adhoc'))).toBe(false)
    expect(err?.held).toBeUndefined()
  })
})
