import { describe, expect, it, vi } from 'vitest'
import { isPageLoad, prefetchShell } from './shell-prefetch'

const API = 'http://api.test'
const FALLBACK = 'http://ts.test'

const SESSION = {
  user: { id: 'u1', name: 'Asha', email: 'asha@example.com', image: null, twoFactorEnabled: false },
  session: { id: 's1', token: 'secret-token', activeOrganizationId: 'o1', ipAddress: '1.2.3.4' },
}
const ORGS = [
  { id: 'o1', name: 'Waimers', slug: 'waimers', metadata: 'x', createdAt: '2026-01-01' },
]

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  })

function page(headers: Record<string, string> = { cookie: 'better-auth.session_token=abc' }) {
  return new Request('https://admin.test/orders', { headers })
}

/** A fake API: answers by path; records what it was asked. */
function fakeApi(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; init: RequestInit }[] = []
  const f = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    return answer(url, init)
  })
  return { fetch: f as unknown as typeof fetch, calls }
}

const normal = (url: URL) => {
  if (url.pathname === '/api/auth/get-session')
    return json(SESSION, { headers: { 'set-cookie': 'a=1; Path=/' } })
  if (url.pathname === '/api/auth/organization/list') return json(ORGS)
  if (url.pathname === '/api/rpc/store/shell')
    return json({ json: { apps: [], at: '2027-01-02T00:00:00.000Z' }, meta: [[1, 'at']] })
  if (url.pathname === '/api/rpc/store/origin') return json({ json: 'https://waimers.in' })
  return new Response('no', { status: 404 })
}

describe('prefetchShell', () => {
  it('reads session, stores, shell and origin with the cookie, all at once', async () => {
    const api = fakeApi(normal)
    const out = await prefetchShell(page(), { api: API, fetch: api.fetch })
    expect(out?.payload).toEqual({
      v: 1,
      session: {
        user: { id: 'u1', name: 'Asha', email: 'asha@example.com', image: null },
        session: { id: 's1', activeOrganizationId: 'o1' },
      },
      stores: [{ id: 'o1', name: 'Waimers', slug: 'waimers' }],
      shell: { json: { apps: [], at: '2027-01-02T00:00:00.000Z' }, meta: [[1, 'at']] },
      storefrontUrl: 'https://waimers.in',
    })
    // The session token never reaches the page.
    expect(JSON.stringify(out)).not.toContain('secret-token')
    expect(out?.setCookies).toEqual(['a=1; Path=/'])
    expect(api.calls).toHaveLength(4)
    const rpc = api.calls.find((c) => c.url.pathname === '/api/rpc/store/shell')
    expect(rpc?.init.method).toBe('POST')
    expect(rpc?.init.body).toBe('{}')
    expect(new Headers(rpc?.init.headers).get('cookie')).toBe('better-auth.session_token=abc')
  })

  it('does not pass the page load Sec-Fetch headers on to the API', async () => {
    const api = fakeApi(normal)
    await prefetchShell(
      page({ cookie: 'c=1', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }),
      {
        api: API,
        fetch: api.fetch,
      },
    )
    for (const c of api.calls) expect(new Headers(c.init.headers).get('sec-fetch-site')).toBeNull()
  })

  it('does not inline anything when signed out', async () => {
    const none = fakeApi(normal)
    expect(await prefetchShell(page({}), { api: API, fetch: none.fetch })).toBeNull()
    expect(none.calls).toHaveLength(0)

    const out = fakeApi((url) =>
      url.pathname === '/api/auth/get-session' ? json(null) : normal(url),
    )
    expect(await prefetchShell(page(), { api: API, fetch: out.fetch })).toBeNull()

    const refused = fakeApi((url) =>
      url.pathname === '/api/auth/get-session' ? new Response('', { status: 401 }) : normal(url),
    )
    expect(await prefetchShell(page(), { api: API, fetch: refused.fetch })).toBeNull()
  })

  it('gives up after the timeout so the page goes as before', async () => {
    const slow = fakeApi(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const started = Date.now()
    expect(await prefetchShell(page(), { api: API, fetch: slow.fetch, timeoutMs: 30 })).toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
    // The slow reads were cancelled, not left running.
    expect(slow.calls.every((c) => c.init.signal?.aborted)).toBe(true)
  })

  it('is null when the stores cannot be read', async () => {
    const api = fakeApi((url) =>
      url.pathname === '/api/auth/organization/list'
        ? new Response('', { status: 500 })
        : normal(url),
    )
    expect(await prefetchShell(page(), { api: API, fetch: api.fetch })).toBeNull()
  })

  it('keeps going with no shell when store.shell fails, like the browser does', async () => {
    const api = fakeApi((url) =>
      url.pathname === '/api/rpc/store/shell'
        ? json({ json: { code: 'FORBIDDEN' } }, { status: 403 })
        : normal(url),
    )
    const out = await prefetchShell(page(), { api: API, fetch: api.fetch })
    expect(out?.payload.shell).toBeNull()
    expect(out?.payload.storefrontUrl).toBe('https://waimers.in')
  })

  it('drops shell and origin without an active store', async () => {
    const noStore = { ...SESSION, session: { ...SESSION.session, activeOrganizationId: null } }
    const api = fakeApi((url) =>
      url.pathname === '/api/auth/get-session' ? json(noStore) : normal(url),
    )
    const out = await prefetchShell(page(), { api: API, fetch: api.fetch })
    expect(out?.payload.shell).toBeNull()
    expect(out?.payload.storefrontUrl).toBe('')
    expect(out?.payload.session.session.activeOrganizationId).toBeNull()
  })

  it('replays an api-rs hand-back on the fallback, like the /api proxy', async () => {
    const api = fakeApi((url) => {
      if (url.origin === API && url.pathname === '/api/rpc/store/shell')
        return new Response('not yet', { status: 501, headers: { 'x-api-rs': 'fallback' } })
      return normal(url)
    })
    const out = await prefetchShell(page(), { api: API, fallback: FALLBACK, fetch: api.fetch })
    expect(out?.payload.shell).not.toBeNull()
    expect(
      api.calls.some((c) => c.url.origin === FALLBACK && c.url.pathname === '/api/rpc/store/shell'),
    ).toBe(true)
  })
})

describe('isPageLoad', () => {
  it('is true only for top-level document loads', () => {
    expect(isPageLoad(new Request('https://a.test/'))).toBe(true)
    expect(
      isPageLoad(
        new Request('https://a.test/', {
          headers: { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' },
        }),
      ),
    ).toBe(true)
    expect(
      isPageLoad(
        new Request('https://a.test/', {
          headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate' },
        }),
      ),
    ).toBe(false)
    expect(
      isPageLoad(
        new Request('https://a.test/', {
          headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' },
        }),
      ),
    ).toBe(false)
    expect(
      isPageLoad(new Request('https://a.test/', { headers: { 'sec-purpose': 'prefetch' } })),
    ).toBe(false)
    expect(isPageLoad(new Request('https://a.test/', { method: 'HEAD' }))).toBe(false)
  })
})
