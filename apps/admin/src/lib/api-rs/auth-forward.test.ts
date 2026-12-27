import { describe, expect, it } from 'vitest'
import { apiRsAuthEnv, authPath, forwardAuth, UNSURE_MESSAGE } from './forward'

const on = apiRsAuthEnv({ API_RS_URL: 'http://127.0.0.1:4640/', API_RS_AUTH: '1' })
const urlOnly = apiRsAuthEnv({ API_RS_URL: 'http://127.0.0.1:4640/' })

type Seen = { url: string; init: RequestInit }

/** A fake api-rs answering every request with `answer()`. */
function fakeRust(answer: () => Response | Promise<Response>) {
  const seen: Seen[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    seen.push({ url, init })
    return answer()
  }) as unknown as typeof fetch
  return { seen, fetcher }
}

/** A fetch that fails like undici does. */
function failing(error: unknown) {
  return (async () => {
    throw error
  }) as unknown as typeof fetch
}

const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' })
const refusedErr = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })

function req(method: string, path: string, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3200/api/auth${path}`, {
    method,
    headers,
    body: method === 'POST' ? '{"email":"a@example.test"}' : undefined,
  })
}

describe('apiRsAuthEnv', () => {
  it('is off unless API_RS_AUTH is set as well as API_RS_URL', () => {
    expect(on.url).toBe('http://127.0.0.1:4640')
    expect(urlOnly.url).toBeNull()
    expect(apiRsAuthEnv({ API_RS_AUTH: '1' }).url).toBeNull()
  })
})

describe('authPath', () => {
  it('takes the part after /api/auth', () => {
    expect(authPath('/api/auth/get-session')).toBe('/get-session')
    expect(authPath('/api/auth')).toBe('/')
  })
})

describe('forwardAuth', () => {
  it('leaves everything to TS when off', async () => {
    const rust = fakeRust(() => new Response('x'))
    const out = await forwardAuth(req('GET', '/get-session'), null, urlOnly, rust.fetcher)
    expect(out).toEqual({ kind: 'ts', limitsCounted: false })
    expect(rust.seen).toHaveLength(0)
  })

  it('passes Rust’s answer through: status, each Set-Cookie, redirect, body', async () => {
    const h = new Headers({
      'x-api-rs': '1',
      location: 'http://localhost:3200/orders',
      'content-type': 'application/json',
    })
    h.append('set-cookie', 'better-auth.session_token=a.b; Path=/; HttpOnly')
    h.append('set-cookie', 'better-auth.state=; Max-Age=0; Path=/')
    const rust = fakeRust(() => new Response('{"ok":true}', { status: 302, headers: h }))
    const out = await forwardAuth(
      req('GET', '/callback/google?state=s&code=c', {
        cookie: 'better-auth.state=x',
        'user-agent': 'ua',
      }),
      null,
      on,
      rust.fetcher,
    )
    expect(out.kind).toBe('rust')
    if (out.kind !== 'rust') return
    expect(out.response.status).toBe(302)
    expect(out.response.headers.get('location')).toBe('http://localhost:3200/orders')
    expect(out.response.headers.getSetCookie()).toEqual([
      'better-auth.session_token=a.b; Path=/; HttpOnly',
      'better-auth.state=; Max-Age=0; Path=/',
    ])
    expect(await out.response.text()).toBe('{"ok":true}')
    expect(rust.seen[0]?.url).toBe('http://127.0.0.1:4640/api/auth/callback/google?state=s&code=c')
    expect(rust.seen[0]?.init.redirect).toBe('manual')
    expect(new Headers(rust.seen[0]?.init.headers).get('cookie')).toBe('better-auth.state=x')
  })

  it('sends the body and the origin / Fetch Metadata headers Rust checks', async () => {
    const rust = fakeRust(() => Response.json({ success: true }, { headers: { 'x-api-rs': '1' } }))
    const r = req('POST', '/email-otp/send-verification-otp', {
      origin: 'http://localhost:3200',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
      'cf-connecting-ip': '1.2.3.4',
    })
    const out = await forwardAuth(r, '{"email":"a@example.test"}', on, rust.fetcher)
    expect(out.kind).toBe('rust')
    const sent = new Headers(rust.seen[0]?.init.headers)
    expect(sent.get('origin')).toBe('http://localhost:3200')
    expect(sent.get('sec-fetch-site')).toBe('same-origin')
    expect(sent.get('cf-connecting-ip')).toBe('1.2.3.4')
    expect(rust.seen[0]?.init.body).toBe('{"email":"a@example.test"}')
  })

  it('hands a fallback to TS and says whether Rust counted the route limits', async () => {
    const plain = fakeRust(
      () =>
        new Response('api-rs fallback: x', { status: 501, headers: { 'x-api-rs': 'fallback' } }),
    )
    expect(await forwardAuth(req('POST', '/sign-out'), '{}', on, plain.fetcher)).toEqual({
      kind: 'ts',
      limitsCounted: false,
    })
    const counted = fakeRust(
      () =>
        new Response('api-rs fallback: x', {
          status: 501,
          headers: { 'x-api-rs': 'fallback', 'x-api-rs-limits': 'counted' },
        }),
    )
    expect(
      await forwardAuth(req('POST', '/email-otp/send-verification-otp'), '{}', on, counted.fetcher),
    ).toEqual({
      kind: 'ts',
      limitsCounted: true,
    })
  })

  it('never runs a sign-in step again in TS after a timeout', async () => {
    for (const path of [
      '/sign-in/email-otp',
      '/passkey/verify-authentication',
      '/sign-out',
      '/email-otp/send-verification-otp',
    ]) {
      const out = await forwardAuth(req('POST', path), '{}', on, failing(timeout))
      expect(out.kind).toBe('unsure')
      if (out.kind !== 'unsure') continue
      expect(out.response.status).toBe(503)
      expect(((await out.response.json()) as { message: string }).message).toBe(UNSURE_MESSAGE)
    }
    // A GET that changes state (the Google callback signs in) is unsure too.
    expect(
      (await forwardAuth(req('GET', '/callback/google?state=s'), null, on, failing(timeout))).kind,
    ).toBe('unsure')
  })

  it('lets reads fall back to TS on a timeout', async () => {
    for (const path of ['/get-session', '/organization/list', '/passkey/list-user-passkeys']) {
      expect(await forwardAuth(req('GET', path), null, on, failing(timeout))).toEqual({
        kind: 'ts',
        limitsCounted: false,
      })
    }
  })

  it('lets TS answer when the connection was refused (Rust never saw it)', async () => {
    expect(
      await forwardAuth(req('POST', '/sign-in/email-otp'), '{}', on, failing(refusedErr)),
    ).toEqual({
      kind: 'ts',
      limitsCounted: false,
    })
  })

  it('lets TS answer an answer that is not from api-rs', async () => {
    const proxy = fakeRust(() => new Response('bad gateway', { status: 502 }))
    expect(await forwardAuth(req('POST', '/sign-in/email-otp'), '{}', on, proxy.fetcher)).toEqual({
      kind: 'ts',
      limitsCounted: false,
    })
  })
})
