import { describe, expect, it } from 'vitest'
import { apiRsEnv, procedurePath, viaApiRs } from './forward'

const on = apiRsEnv({ API_RS_URL: 'http://127.0.0.1:4640/', API_RS_PATHS: 'orders.list, orders.tiles' })
const post = (path: string, body = '{"json":{}}') =>
  new Request(`http://admin.test${path}`, {
    method: 'POST',
    body,
    headers: { cookie: 'better-auth.session_token=x', 'content-type': 'application/json' },
  })
const reply = (status: number, header: string | null, body = '{"json":1,"meta":[]}') => {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(body, { status, headers: header ? { 'x-api-rs': header } : {} })
  }) as unknown as typeof fetch
  return { calls, fetcher }
}

describe('api-rs hook', () => {
  it('is off unless both the URL and the paths are set', async () => {
    expect(apiRsEnv({}).url).toBeNull()
    expect(apiRsEnv({ API_RS_URL: 'ftp://x' }).url).toBeNull()
    const { calls, fetcher } = reply(200, '1')
    const off = apiRsEnv({ API_RS_URL: 'http://127.0.0.1:4640' })
    const r = await viaApiRs(post('/api/rpc/orders/list'), off, fetcher)
    expect('request' in r).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('reads procedure paths and never takes the batch route', () => {
    expect(procedurePath('/api/rpc/orders/list')).toBe('orders.list')
    expect(procedurePath('/api/rpc/__batch__')).toBeNull()
    expect(procedurePath('/api/rpc/../x')).toBeNull()
    expect(procedurePath('/other/orders/list')).toBeNull()
  })

  it("uses Rust's answer, error or not, when it says x-api-rs: 1", async () => {
    const { calls, fetcher } = reply(403, '1', '{"json":{"code":"FORBIDDEN"},"meta":[]}')
    const r = await viaApiRs(post('/api/rpc/orders/list'), on, fetcher)
    expect('response' in r && r.response.status).toBe(403)
    expect(calls[0]?.url).toBe('http://127.0.0.1:4640/api/rpc/orders/list')
    expect(new Headers(calls[0]?.init.headers).get('cookie')).toBe('better-auth.session_token=x')
  })

  it('falls back to TS with the same body on a fallback, a failure or an unlisted path', async () => {
    for (const [status, header] of [[501, 'fallback'], [502, null]] as const) {
      const { fetcher } = reply(status, header)
      const r = await viaApiRs(post('/api/rpc/orders/list', '{"json":{"page":2}}'), on, fetcher)
      expect('request' in r && (await r.request.text())).toBe('{"json":{"page":2}}')
    }
    const boom = (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    const r = await viaApiRs(post('/api/rpc/orders/tiles'), on, boom)
    expect('request' in r).toBe(true)
    const { calls, fetcher } = reply(200, '1')
    await viaApiRs(post('/api/rpc/orders/refund'), on, fetcher)
    expect(calls).toHaveLength(0)
  })
})
