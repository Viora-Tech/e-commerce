import { describe, expect, it } from 'vitest'
import { HONO_FORWARD_HEADER, HONO_HOST_HEADER } from '../hono-island/route'
import {
  askRustPlace,
  CheckingOrderError,
  type PlaceDeps,
  placeWithRust,
  type RustPlaced,
  type RustPlaceOutcome,
  readRustPlace,
} from './place-rule'

const placed: RustPlaced = {
  orderId: '0199a000-0000-7000-8000-000000000001',
  orderNumber: 1001,
  draftNumber: null,
  resumedDraft: false,
  attemptId: '0199a000-0000-7000-8000-000000000002',
  paymentStatus: 'created',
  session: null,
  replayed: false,
  depositPaise: 0,
  balanceDuePaise: 0,
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

/** A fetch failure the way undici throws it: a TypeError with the socket error as its cause. */
const netError = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } })

describe('readRustPlace', () => {
  it('placed: Rust committed', async () => {
    expect(await readRustPlace(json({ placed }))).toEqual({ kind: 'placed', placed })
  })

  it('refused: Rust rolled back with TS error code', async () => {
    expect(await readRustPlace(json({ refused: { code: 'OUT_OF_STOCK', detail: {} } }))).toEqual({
      kind: 'refused',
      code: 'OUT_OF_STOCK',
    })
  })

  it('501 + x-rs-fallback, 403 and 404 are hand-backs (nothing written)', async () => {
    const fb = new Response('not ported', {
      status: 501,
      headers: { 'x-rs-fallback': 'gift cards spent' },
    })
    expect(await readRustPlace(fb)).toEqual({ kind: 'handback', reason: 'gift cards spent' })
    expect(await readRustPlace(new Response('', { status: 403 }))).toEqual({
      kind: 'handback',
      reason: 'status-403',
    })
    expect(await readRustPlace(new Response('', { status: 404 }))).toEqual({
      kind: 'handback',
      reason: 'status-404',
    })
  })

  it('500, 502, 503, 504 and odd answers are unknown: Rust may have committed', async () => {
    for (const status of [500, 502, 503, 504, 201, 302]) {
      expect((await readRustPlace(new Response('', { status }))).kind).toBe('unknown')
    }
    expect(await readRustPlace(new Response('not json', { status: 200 }))).toEqual({
      kind: 'unknown',
      reason: 'answer not understood',
    })
    expect((await readRustPlace(json({ placed: { orderId: 1 } }))).kind).toBe('unknown')
    expect((await readRustPlace(json({ refused: { code: 5 } }))).kind).toBe('unknown')
  })

  it('a timeout or a network error after sending is unknown; a refused connection is a hand-back', async () => {
    expect(await readRustPlace(null, new DOMException('timeout', 'TimeoutError'))).toEqual({
      kind: 'unknown',
      reason: 'timeout',
    })
    expect(await readRustPlace(null, netError('ECONNRESET'))).toEqual({
      kind: 'unknown',
      reason: 'network error',
    })
    expect(await readRustPlace(null, new Error('socket hang up'))).toEqual({
      kind: 'unknown',
      reason: 'network error',
    })
    expect(await readRustPlace(null, netError('ECONNREFUSED'))).toEqual({
      kind: 'handback',
      reason: 'unreachable',
    })
  })
})

describe('askRustPlace', () => {
  const ask = {
    url: 'http://storefront-rs:4600',
    secret: 'secret',
    storeId: 'store-1',
    host: 'shop.test',
    headers: new Headers({ host: 'shop.test', cookie: 'wc_cart=1', 'accept-encoding': 'gzip' }),
    body: { cartId: 'c1' },
  }

  it('posts the input to checkout/place, signed with the store and host', async () => {
    const seen = { url: '', init: {} as RequestInit }
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.url = url
      seen.init = init
      return json({ placed })
    }) as unknown as typeof fetch
    expect(await askRustPlace({ ...ask, fetchImpl })).toEqual({ kind: 'placed', placed })
    expect(seen.url).toBe('http://storefront-rs:4600/rs/actions/checkout/place')
    expect(seen.init.method).toBe('POST')
    expect(JSON.parse(String(seen.init.body))).toEqual({ cartId: 'c1' })
    const h = seen.init.headers as Headers
    expect(h.get(HONO_HOST_HEADER)).toBe('shop.test')
    expect(h.get(HONO_FORWARD_HEADER)).toBeTruthy()
    expect(h.get('cookie')).toBe('wc_cart=1')
    expect(h.get('accept-encoding')).toBeNull()
    expect(h.get('content-type')).toBe('application/json')
  })

  it('a Rust that answers too late is unknown, never a hand-back', async () => {
    const fetchImpl = ((_: string, init: RequestInit) =>
      new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as unknown as typeof fetch
    expect(await askRustPlace({ ...ask, fetchImpl, timeoutMs: 20 })).toEqual({
      kind: 'unknown',
      reason: 'timeout',
    })
  })

  it('a body that breaks half way is unknown', async () => {
    const fetchImpl = (async () => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"placed":'))
          c.error(new Error('reset'))
        },
      })
      return new Response(body, { status: 200 })
    }) as unknown as typeof fetch
    expect((await askRustPlace({ ...ask, fetchImpl })).kind).toBe('unknown')
  })
})

describe('placeWithRust (the backup rule)', () => {
  type Calls = { ts: number; pay: RustPlaced[]; find: number; logs: string[] }
  const deps = (
    outcome: RustPlaceOutcome,
    found: RustPlaced | null | Error = null,
  ): { d: PlaceDeps<string>; calls: Calls } => {
    const calls: Calls = { ts: 0, pay: [], find: 0, logs: [] }
    return {
      calls,
      d: {
        askRust: async () => outcome,
        placeInTs: async () => {
          calls.ts++
          return 'ts'
        },
        payPlaced: async (p) => {
          calls.pay.push(p)
          return 'paid'
        },
        findPlaced: async () => {
          calls.find++
          if (found instanceof Error) throw found
          return found
        },
        log: async (path, reason) => {
          calls.logs.push(`${path}:${reason}`)
        },
      },
    }
  }

  it('Rust committed: the gateway is started for that order, Next never places', async () => {
    const { d, calls } = deps({ kind: 'placed', placed })
    expect(await placeWithRust(d)).toBe('paid')
    expect(calls).toEqual({ ts: 0, pay: [placed], find: 0, logs: ['place:placed'] })
  })

  it('a clean refusal: Next places it itself (TS refuses with its own error)', async () => {
    const { d, calls } = deps({ kind: 'refused', code: 'OUT_OF_STOCK' })
    expect(await placeWithRust(d)).toBe('ts')
    expect(calls).toEqual({ ts: 1, pay: [], find: 0, logs: ['place:refused:OUT_OF_STOCK'] })
  })

  it('a hand-back before commit: Next places it as today', async () => {
    const { d, calls } = deps({ kind: 'handback', reason: 'gift cards spent' })
    expect(await placeWithRust(d)).toBe('ts')
    expect(calls).toEqual({ ts: 1, pay: [], find: 0, logs: ['place:handback:gift cards spent'] })
  })

  it('unknown and the cart has an order: that order is used, never a second one', async () => {
    const { d, calls } = deps({ kind: 'unknown', reason: 'timeout' }, placed)
    expect(await placeWithRust(d)).toBe('paid')
    expect(calls.ts).toBe(0)
    expect(calls.find).toBe(1)
    expect(calls.pay).toEqual([placed])
    expect(calls.logs).toEqual(['place:unknown:timeout', 'place:unknown:found'])
  })

  it('unknown and no order: the shopper is told we are checking; nothing is placed', async () => {
    const { d, calls } = deps({ kind: 'unknown', reason: 'status-500' }, null)
    await expect(placeWithRust(d)).rejects.toBeInstanceOf(CheckingOrderError)
    expect(calls.ts).toBe(0)
    expect(calls.pay).toEqual([])
  })

  it('unknown and the lookup fails (cart still locked): checking, nothing placed', async () => {
    const { d, calls } = deps({ kind: 'unknown', reason: 'timeout' }, new Error('lock timeout'))
    await expect(placeWithRust(d)).rejects.toThrow(/lock timeout/)
    expect(calls.ts).toBe(0)
    expect(calls.pay).toEqual([])
  })
})
