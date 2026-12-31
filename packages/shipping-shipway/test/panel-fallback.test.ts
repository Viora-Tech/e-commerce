/**
 * "Send to courier panel when booking fails" on Shipway. Shipway has NO test mode: every answer
 * here comes from a fake `fetch`; never give a provider the global fetch or real credentials.
 */
import { CourierError } from '@commerce/shipping'
import { sampleShipment } from '@commerce/shipping/testing'
import { describe, expect, it } from 'vitest'
import { ShipwayProvider } from '../src/shipway'

type Answer = (body: Record<string, unknown>) => unknown

/** A fetch that answers `/v2orders` and `/Cancelorders/` from functions and records each body. */
function fakeShipway(v2orders: Answer, cancel: Answer = () => ({ success: true })) {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : '')
    const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>
    calls.push({ path: url.pathname, body })
    const answer = url.pathname.endsWith('/v2orders') ? v2orders(body) : cancel(body)
    return new Response(JSON.stringify(answer), { status: 200 })
  }
  const p = new ShipwayProvider({
    email: 'owner@example.com',
    licenseKey: 'test-license',
    warehouseId: '6430',
    originPincode: '131028',
    now: () => new Date('2026-12-31T08:30:00Z'),
    fetchImpl: impl,
  })
  return { p, calls }
}

const booked = (awb: string) => ({
  success: true,
  message: 'Order has been added successfully.',
  awb_response: { success: true, AWB: awb, carrier_id: 3411 },
})

const refused = { success: false, message: 'Carrier not serviceable for this pincode' }

const keep = {
  ...sampleShipment,
  orderNumber: 2668,
  weightGrams: 1200,
  dimensionsCm: { length: 30, width: 20, height: 10 },
  keepUnbookedOnFailure: true,
}

const caught = (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e as CourierError)

describe('Shipway: send to the panel when booking fails', () => {
  it('sends a refused order again with no warehouse or carrier, and the real box', async () => {
    const { p, calls } = fakeShipway((body) =>
      body.warehouse_id ? refused : { success: true, message: 'Order has been added.' },
    )
    const err = await caught(p.createShipment({ ...keep, serviceId: '3411' }))
    expect(err).toBeInstanceOf(CourierError)
    expect(err?.held).toEqual({ externalOrderId: '2668' })
    expect(err?.message).toContain('The order is in Shipway as 2668, not booked.')
    const plain = calls[1]?.body ?? {}
    expect(plain).not.toHaveProperty('warehouse_id')
    expect(plain).not.toHaveProperty('return_warehouse_id')
    expect(plain).not.toHaveProperty('carrier_id')
    expect(plain).toMatchObject({
      order_id: '2668',
      order_weight: '1200',
      box_length: '30',
      box_breadth: '20',
      box_height: '10',
    })
  })

  it('sends nothing more when the setting is off', async () => {
    const { p, calls } = fakeShipway(() => refused)
    const err = await caught(p.createShipment({ ...keep, keepUnbookedOnFailure: false }))
    expect(err?.held).toBeUndefined()
    expect(calls).toHaveLength(1)
  })

  it('gives the plain refusal when Shipway turns the plain order down too', async () => {
    const { p, calls } = fakeShipway(() => refused)
    const err = await caught(p.createShipment(keep))
    expect(err?.held).toBeUndefined()
    expect(err?.message).not.toContain('The order is in Shipway as')
    expect(calls).toHaveLength(2)
  })

  it('says where an order Shipway saved without an AWB waits, without a second call', async () => {
    const { p, calls } = fakeShipway(() => ({
      success: true,
      message: 'Order has been added successfully.',
      awb_response: { success: false, message: 'Insufficient wallet balance' },
    }))
    const err = await caught(p.createShipment(keep))
    expect(err?.held).toEqual({ externalOrderId: '2668' })
    expect(calls).toHaveLength(1)
  })

  it('books the waiting order under its own id when booked again', async () => {
    const { p, calls } = fakeShipway(() => booked('1333110020999'))
    const r = await p.createShipment({
      ...keep,
      pushed: { externalOrderId: '2668' },
      usedOrderRefs: ['2668'],
    })
    expect(r).toMatchObject({ waybill: '1333110020999', providerRef: '2668' })
    expect(calls.map((c) => c.body.order_id)).toEqual(['2668'])
  })

  it('books the next id and cancels the waiting one when Shipway only updated it', async () => {
    const { p, calls } = fakeShipway((body) =>
      body.order_id === '2668'
        ? { success: true, message: 'Order has been updated successfully.' }
        : booked('1333110021000'),
    )
    const r = await p.createShipment({
      ...keep,
      pushed: { externalOrderId: '2668' },
      usedOrderRefs: ['2668'],
    })
    expect(r.providerRef).toBe('2668-1')
    expect(calls.map((c) => [c.path, c.body.order_id ?? c.body.order_ids])).toEqual([
      ['/api/v2orders', '2668'],
      ['/api/v2orders', '2668-1'],
      ['/api/Cancelorders/', ['2668']],
    ])
  })

  it('never leaves a second unbooked copy beside the waiting order', async () => {
    const { p, calls } = fakeShipway((body) =>
      body.order_id === '2668'
        ? { success: true, message: 'Order has been updated successfully.' }
        : {
            success: true,
            message: 'Order has been added successfully.',
            awb_response: { success: false, message: 'Insufficient wallet balance' },
          },
    )
    const err = await caught(
      p.createShipment({ ...keep, pushed: { externalOrderId: '2668' }, usedOrderRefs: ['2668'] }),
    )
    expect(err?.held).toEqual({ externalOrderId: '2668' })
    expect(err?.message).toContain('The order is in Shipway as 2668.')
    expect(calls.at(-1)).toEqual({ path: '/api/Cancelorders/', body: { order_ids: ['2668-1'] } })
  })

  it('takes a waiting order back with Cancelorders, and says when Shipway refuses', async () => {
    const ok = fakeShipway(() => ({}))
    await ok.p.cancelPushedOrder({ externalOrderId: '2668' })
    expect(ok.calls).toEqual([{ path: '/api/Cancelorders/', body: { order_ids: ['2668'] } }])
    const no = fakeShipway(
      () => ({}),
      () => ({ success: false, message: 'Order has AWB' }),
    )
    await expect(no.p.cancelPushedOrder({ externalOrderId: '2668' })).rejects.toThrow(
      'Shipway did not cancel order 2668: Order has AWB',
    )
  })
})
