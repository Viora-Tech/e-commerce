import { describe, expect, it, vi } from 'vitest'
import { HONO_FORWARD_HEADER, HONO_HOST_HEADER, honoForwardNonce } from '../hono-island/route'
import { askRust, type RustAsk } from './ask'

const SECRET = 'test-secret-test-secret-test-secret'

function ask(fetchImpl: typeof fetch, over: Partial<RustAsk> = {}): RustAsk {
  return {
    url: 'http://storefront-rs:4600',
    timeoutMs: 50,
    secret: SECRET,
    storeId: 'store-1',
    host: 'shop.example',
    nonce: 'nonce12345',
    method: 'GET',
    path: '/products.json?limit=2',
    headers: new Headers({ 'x-store-id': 'store-1', cookie: 'a=1', host: 'shop.example' }),
    fetchImpl,
    ...over,
  }
}

const rustAnswer = (status: number, body = '{}', extra: Record<string, string> = {}) =>
  new Response(status === 301 ? null : body, {
    status,
    headers: { 'content-type': 'application/json', 'x-storefront-render': 'rust', ...extra },
  })

describe('askRust', () => {
  it('passes Rust’s good answer through, signed request, marked rust', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      rustAnswer(200, '{"products":[]}', { 'set-cookie': 'x=1', 'cache-control': 'public' }),
    )
    const result = await askRust(ask(fetchImpl as unknown as typeof fetch))
    expect(result.verdict).toEqual({ use: true })
    expect(result.response?.status).toBe(200)
    expect(await result.response?.text()).toBe('{"products":[]}')
    expect(result.response?.headers.get('x-storefront-render')).toBe('rust')
    expect(result.response?.headers.get('cache-control')).toBe('public')
    expect(result.response?.headers.get('set-cookie')).toBeNull()

    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(url).toBe('http://storefront-rs:4600/products.json?limit=2')
    const sent = new Headers(init?.headers)
    expect(sent.get('host')).toBeNull()
    expect(sent.get('cookie')).toBe('a=1')
    expect(sent.get(HONO_HOST_HEADER)).toBe('shop.example')
    const nonce = honoForwardNonce(
      SECRET,
      { storeId: 'store-1', host: 'shop.example' },
      sent.get(HONO_FORWARD_HEADER),
    )
    expect(nonce).toBe('nonce12345')
  })

  it('passes a redirect through', async () => {
    const result = await askRust(
      ask((async () => rustAnswer(301, '', { location: '/x' })) as unknown as typeof fetch),
    )
    expect(result.response?.status).toBe(301)
    expect(result.response?.headers.get('location')).toBe('/x')
  })

  it('sends no body for HEAD', async () => {
    const result = await askRust(
      ask((async () => rustAnswer(200, 'body')) as unknown as typeof fetch, { method: 'HEAD' }),
    )
    expect(result.response?.body).toBeNull()
  })

  it('falls back on a 404 without counting a failure', async () => {
    const result = await askRust(ask((async () => rustAnswer(404)) as unknown as typeof fetch))
    expect(result.response).toBeNull()
    expect(result.verdict).toEqual({ use: false, reason: 'not-found', failure: false })
  })

  it('falls back on a 500', async () => {
    const result = await askRust(ask((async () => rustAnswer(500)) as unknown as typeof fetch))
    expect(result.response).toBeNull()
    expect(result.verdict).toMatchObject({ use: false, reason: 'status-500', failure: true })
  })

  it('falls back when Rust cannot be reached', async () => {
    const result = await askRust(
      ask((async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch),
    )
    expect(result.verdict).toMatchObject({ use: false, reason: 'unreachable', failure: true })
  })

  it('falls back after the timeout', async () => {
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as unknown as typeof fetch
    const result = await askRust(ask(hang, { timeoutMs: 10 }))
    expect(result.verdict).toMatchObject({ use: false, reason: 'timeout', failure: true })
  })

  it('does not call Rust when anything it needs is missing', async () => {
    const fetchImpl = vi.fn()
    const result = await askRust(ask(fetchImpl as unknown as typeof fetch, { url: null }))
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(result.verdict).toEqual({ use: false, reason: 'not-configured', failure: false })
    await askRust(ask(fetchImpl as unknown as typeof fetch, { nonce: '' }))
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
