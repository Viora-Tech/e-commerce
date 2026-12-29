import { describe, expect, it } from 'vitest'
import { askRustAction, type RustActionAsk, rustActionGroups, rustCartIdOf } from './action'

const base: RustActionAsk = {
  url: 'http://storefront-rs:4600',
  timeoutMs: 1000,
  secret: 'secret',
  storeId: 'store-1',
  host: 'shop.test',
  action: 'theme/cart-add',
  method: 'POST',
  body: new TextEncoder().encode('{"id":"1","quantity":1}').buffer as ArrayBuffer,
  headers: new Headers({ 'content-type': 'application/json', host: 'shop.test', cookie: 'a=1' }),
}

const stub = (res: Response | Error) =>
  (async () => {
    if (res instanceof Error) throw res
    return res
  }) as unknown as typeof fetch

describe('askRustAction', () => {
  it('reads the action groups', () => {
    expect([...rustActionGroups(' Cart ,,')]).toEqual(['cart'])
    expect(rustActionGroups(undefined).size).toBe(0)
  })

  it('passes Rust answers on with every cookie, signed with the store and host', async () => {
    const seen = { url: '', init: {} as RequestInit }
    const res = new Response('{"ok":true}', { status: 200 })
    res.headers.append('set-cookie', 'wc_cart=abc; Path=/')
    res.headers.append('set-cookie', 'wc_x=1; Path=/')
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.url = url
      seen.init = init
      return res
    }) as unknown as typeof fetch
    const out = await askRustAction({ ...base, fetchImpl })
    expect(out.reason).toBeNull()
    expect(out.response?.status).toBe(200)
    expect(out.response?.headers.getSetCookie()).toEqual(['wc_cart=abc; Path=/', 'wc_x=1; Path=/'])
    expect(out.response?.headers.get('x-storefront-render')).toBe('rust')
    expect(seen.url).toBe('http://storefront-rs:4600/rs/actions/theme/cart-add')
    const h = new Headers(seen.init.headers)
    expect(h.get('x-hono-forward')).toMatch(/^[a-f0-9]{32}\./)
    expect(h.get('x-hono-host')).toBe('shop.test')
    expect(h.get('cookie')).toBe('a=1')
    expect(h.get('host')).toBeNull()
  })

  it('keeps redirects and refusals from Rust', async () => {
    const r303 = await askRustAction({
      ...base,
      fetchImpl: stub(new Response(null, { status: 303, headers: { location: '/cart' } })),
    })
    expect(r303.response?.status).toBe(303)
    expect(r303.response?.headers.get('location')).toBe('/cart')
    const r422 = await askRustAction({
      ...base,
      fetchImpl: stub(new Response('{}', { status: 422 })),
    })
    expect(r422.response?.status).toBe(422)
  })

  it('hands to Next on a hand-back, an error, a timeout or no settings', async () => {
    const back = await askRustAction({
      ...base,
      fetchImpl: stub(new Response('', { status: 501, headers: { 'x-rs-fallback': 'chat' } })),
    })
    expect(back).toEqual({ response: null, reason: 'chat' })
    const err = await askRustAction({ ...base, fetchImpl: stub(new Response('', { status: 500 })) })
    expect(err).toEqual({ response: null, reason: 'status-500' })
    const down = await askRustAction({ ...base, fetchImpl: stub(new TypeError('fetch failed')) })
    expect(down).toEqual({ response: null, reason: 'unreachable' })
    const slow = await askRustAction({
      ...base,
      fetchImpl: stub(new DOMException('timeout', 'TimeoutError') as unknown as Error),
    })
    expect(slow.reason).toBe('timeout')
    expect((await askRustAction({ ...base, url: null })).reason).toBe('not-configured')
  })
})

describe('rustCartIdOf', () => {
  it('reads the cart id from the cookies Rust sets', () => {
    const id = '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b'
    expect(rustCartIdOf(['wc_x=1; Path=/', `wc_cart=${id}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`])).toBe(id)
    expect(rustCartIdOf(['wc_cart=junk; Path=/'])).toBeNull()
    expect(rustCartIdOf([])).toBeNull()
  })
})
