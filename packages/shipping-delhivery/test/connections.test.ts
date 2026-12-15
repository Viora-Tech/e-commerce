/** SOURCE OF TRUTH: which Delhivery calls use kept-open connections — WHAT: price and PIN code lookups share connections a checkout opened early; a booking and a cancel go by plain fetch and are sent once when the connection is reset / WHY: a booking asked twice could book twice. A local server stands in for Delhivery. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { sampleShipment } from '@commerce/shipping/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { DelhiveryProvider } from '../src/delhivery'

let stop: () => Promise<void> = async () => undefined
let seen: string[] = []
let opened = 0

async function delhivery(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  seen = []
  opened = 0
  const sockets = new Set<Socket>()
  const server = createServer((req, res) => {
    seen.push((req.url ?? '').split('?')[0] ?? '')
    handler(req, res)
  })
  server.on('connection', (s) => {
    opened += 1
    sockets.add(s)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  stop = async () => {
    for (const s of sockets) s.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
  return new DelhiveryProvider({
    apiToken: 't',
    clientName: 'c',
    pickupLocationName: 'p',
    originPincode: '110001',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  })
}

const json = (res: ServerResponse, body: unknown) => {
  const text = JSON.stringify(body)
  res.setHeader('Content-Length', String(Buffer.byteLength(text)))
  res.end(text)
}

afterEach(() => stop())

describe('Delhivery connections', () => {
  it('a checkout quote opens no connection of its own once checkout opened them', async () => {
    const p = await delhivery((req, res) => {
      const path = req.url ?? ''
      if (path.includes('expected_tat')) json(res, { data: { tat: 3 } })
      else if (path.includes('pin-codes'))
        json(res, { delivery_codes: [{ postal_code: { cod: 'Y', pre_paid: 'Y' } }] })
      else json(res, [{ total_amount: 59.14 }])
    })
    await p.openConnections()
    expect(opened).toBe(9)
    const rate = {
      originPincode: '110001',
      destinationPincode: '560001',
      weightGrams: 500,
      declaredValuePaise: 150_000,
    }
    const [prepaid] = await Promise.all([
      p.quoteOptions({ ...rate, paymentMode: 'prepaid' }),
      p.quoteOptions({ ...rate, paymentMode: 'cod' }),
      p.checkServiceability({ originPincode: '110001', destinationPincode: '560001' }),
    ])
    expect(prepaid.map((o) => o.pricePaise)).toEqual([5914, 5914])
    expect(opened).toBe(9)
  })

  it('a booking whose connection is reset is sent once', async () => {
    const p = await delhivery((req, res) => {
      if (req.url?.includes('/waybill/')) json(res, '123456')
      else req.socket.destroy()
    })
    await expect(p.createShipment(sampleShipment)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(seen.filter((path) => path === '/api/cmu/create.json')).toHaveLength(1)
  })

  it('a cancel whose connection is reset is sent once, even after lookups kept one open', async () => {
    const p = await delhivery((req, res) => {
      if (req.url?.includes('pin-codes')) json(res, { delivery_codes: [] })
      else req.socket.destroy()
    })
    await p.checkServiceability({ originPincode: '110001', destinationPincode: '560001' })
    await expect(p.cancel('123456')).rejects.toMatchObject({ kind: 'unavailable' })
    expect(seen.filter((path) => path === '/api/p/edit')).toHaveLength(1)
  })
})
