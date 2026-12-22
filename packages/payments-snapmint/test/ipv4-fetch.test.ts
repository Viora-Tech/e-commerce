import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ opts: null as Record<string, unknown> | null, body: '' }))

vi.mock('node:https', () => ({
  request: (_url: URL, opts: Record<string, unknown>, onRes: (res: EventEmitter) => void) => {
    seen.opts = opts
    const req = new EventEmitter() as EventEmitter & {
      write: (b: string) => void
      end: () => void
    }
    req.write = (b) => {
      seen.body += b
    }
    req.end = () => {
      const res = Object.assign(new EventEmitter(), {
        statusCode: 403,
        statusMessage: 'Forbidden',
        headers: { server: 'cloudflare' },
      })
      onRes(res)
      res.emit('data', Buffer.from('blocked'))
      res.emit('end')
    }
    return req
  },
}))

const { ipv4Fetch } = await import('../src/ipv4-fetch')

describe('ipv4Fetch (Snapmint Visibility V2 over IPv4, 22 Dec 2026)', () => {
  beforeEach(() => {
    seen.opts = null
    seen.body = ''
  })

  it('connects over IPv4 with the method, headers and body given', async () => {
    const res = await ipv4Fetch('https://apis.snapmint.com/ext/v1/visibility', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Basic x' },
      body: '{"a":1}',
    })
    expect(seen.opts?.family).toBe(4)
    expect(seen.opts?.method).toBe('POST')
    expect(seen.opts?.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Basic x',
      'content-length': '7',
    })
    expect(seen.body).toBe('{"a":1}')
    expect(res.status).toBe(403)
    expect(res.headers.get('server')).toBe('cloudflare')
    expect(await res.text()).toBe('blocked')
  })
})

describe('SnapmintProvider with no fetch passed in', () => {
  it('still goes over IPv4 after the global fetch is wrapped (as Next.js does)', async () => {
    seen.opts = null
    const real = globalThis.fetch
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      real(input, init)) as typeof fetch
    try {
      const { SnapmintProvider } = await import('../src/snapmint')
      const p = new SnapmintProvider({
        merchantId: '12345',
        merchantKey: 'k',
        merchantToken: 't',
        mode: 'live',
      })
      await p
        .checkAvailability({
          amountPaise: 100000,
          customer: { name: 'Asha Verma', phone: '9876543210' },
          shipping: {
            name: 'Asha Verma',
            line1: 'Flat 4',
            city: 'Pune',
            state: 'MH',
            postalCode: '411001',
            country: 'IN',
          },
        })
        .catch(() => undefined)
      expect((seen.opts as Record<string, unknown> | null)?.family).toBe(4)
    } finally {
      globalThis.fetch = real
    }
  })
})
