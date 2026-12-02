import { describe, expect, it } from 'vitest'
import { billedChargeOf } from '../src/billed'
import { ShiprocketProvider } from '../src/shiprocket'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fetch answering from a route table (no real Shiprocket call). */
function fakeFetch(routes: Record<string, () => Response>) {
  const paths: string[] = []
  const impl: typeof fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    paths.push(url.pathname)
    const route = Object.entries(routes).find(([p]) => url.pathname.endsWith(p))?.[1]
    return route ? route() : new Response('not found', { status: 404 })
  }
  return { impl, paths }
}

const config = {
  email: 'api-user@shop.example',
  password: 'secret',
  pickupLocationName: 'Main',
  originPincode: '131028',
}

describe('Shiprocket billed charges', () => {
  it('reads the freight at the charged weight, with the weight in grams and the zone', () => {
    const bill = billedChargeOf({
      data: {
        awb_data: {
          applied_weight: '0.5',
          charges: {
            zone: 'z_d',
            freight_charges: '74.47',
            charged_weight: '2',
            charged_weight_amount: '210.00',
            cod_charges: '30',
          },
        },
      },
    })
    expect(bill).toEqual({
      freightPaise: 24_000,
      initialPaise: 10_447,
      chargedWeightGrams: 2000,
      zone: 'z_d',
      at: null,
    })
  })

  it('falls back to the applied weight amount, and is null with no freight yet', () => {
    expect(
      billedChargeOf({ data: { awb_data: { charges: { applied_weight_amount: 62 } } } })
        ?.freightPaise,
    ).toBe(6200)
    expect(billedChargeOf({ data: { awb_data: { charges: { freight_charges: '' } } } })).toBeNull()
    expect(billedChargeOf(undefined)).toBeNull()
  })

  it('asks per shipment id and keys the answer by waybill', async () => {
    const f = fakeFetch({
      '/auth/login': () => json({ token: 'tok' }),
      '/shipments/777': () => json({ data: { order_id: 901 } }),
      '/orders/show/901': () =>
        json({ data: { awb_data: { charges: { freight_charges: '80', charged_weight: '1.5' } } } }),
    })
    const p = new ShiprocketProvider({ ...config, fetchImpl: f.impl })
    const bills = await p.billedCharges([
      { waybill: 'AWB1', providerRef: '777' },
      { waybill: 'AWB2', providerRef: null },
    ])
    expect(bills.get('AWB1')?.freightPaise).toBe(8000)
    expect(bills.get('AWB1')?.chargedWeightGrams).toBe(1500)
    expect(bills.get('AWB2')).toBeNull()
  })
})
