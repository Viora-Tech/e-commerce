/** SOURCE OF TRUTH: which RapidShyp calls use kept-open connections — WHAT: the serviceability (price) lookup is asked once more when a kept connection was closed; a call that changes something is sent once / WHY: a booking asked twice could book twice. A local server stands in for RapidShyp. */
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { RapidshypProvider } from '../src/rapidshyp'

const SERVICEABILITY = '/rapidshyp/apis/v1/serviceabilty_check'
let stop: () => Promise<void> = async () => undefined
afterEach(() => stop())

/** Answers every request, except those `resetOn` picks: their connection is closed instead. */
async function rapidshyp(resetOn: (path: string, nth: number) => boolean) {
  const seen: string[] = []
  const sockets = new Set<Socket>()
  const server = createServer((req, res) => {
    seen.push(req.url ?? '')
    if (resetOn(req.url ?? '', seen.length)) return void req.socket.destroy()
    const body = JSON.stringify({
      status: true,
      serviceable_courier_list: [{ courier_code: '1', courier_name: 'A', total_freight: 70 }],
    })
    res.setHeader('Content-Length', String(body.length))
    req.resume().on('end', () => res.end(body))
  })
  server.on('connection', (s) => sockets.add(s))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  stop = async () => {
    for (const s of sockets) s.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
  const provider = new RapidshypProvider({
    apiKey: 'k',
    storeName: 'DEFAULT',
    pickupAddressName: 'p',
    originPincode: '110001',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  })
  return { provider, seen }
}

const RATE = {
  originPincode: '110001',
  destinationPincode: '560001',
  weightGrams: 500,
  declaredValuePaise: 150_000,
  paymentMode: 'cod' as const,
}

describe('RapidShyp connections', () => {
  it('asks a price lookup once more when the kept connection was closed', async () => {
    const { provider, seen } = await rapidshyp((_path, nth) => nth === 2)
    expect(await provider.quoteRate(RATE)).toMatchObject({ pricePaise: 7000 })
    expect(await provider.quoteRate(RATE)).toMatchObject({ pricePaise: 7000 })
    expect(seen).toEqual([SERVICEABILITY, SERVICEABILITY, SERVICEABILITY])
  })

  it('sends a delivery reattempt once when the connection is reset', async () => {
    const { provider, seen } = await rapidshyp((path) => path !== SERVICEABILITY)
    await provider.quoteRate(RATE)
    await expect(provider.ndrAction({ waybill: 'AWB1', action: 'reattempt' })).rejects.toBeDefined()
    expect(seen.filter((path) => path !== SERVICEABILITY)).toHaveLength(1)
  })
})
