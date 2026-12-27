/**
 * A local fake of the Razorpay API calls the order page makes (refunds and captures), so the
 * sweep never reaches Razorpay. One instance per side: TS's adapter reaches its own through
 * `RAZORPAY_BASE_URL` (packages/payments-razorpay/src/razorpay.ts), api-rs its own through the
 * same variable, so each side's requests and answers can be compared after a case.
 *
 * Made-up keys only: a request without `rzp_test_pwfake:pw-fake-secret` (basic auth) is a 401.
 * Payment ids drive the answers:
 * - `pay_pwfail…`: every create (refund, capture) is refused with a 400;
 * - `pay_pwpend…`: a refund is created `pending`, else `processed`;
 * - anything else: the call works. Refund ids count up per instance (`rfnd_pw_1`, …).
 *
 * outside-pay (wave 2), Connect Razorpay: `POST /token` (RAZORPAY_AUTH_BASE_URL) for client
 * `pw-oauth-client:pw-oauth-secret` only: code `pw-code` gives tokens for account `acc_pw`,
 * `pw-code-hookfail` for `acc_pwfail`, `pw-code-odd` tokens whose expiry is text ("3600"),
 * anything else a 400 `invalid_grant`; refresh token `pw-refresh` gives new tokens, anything else
 * a 400. Webhooks (`/v2/accounts/{acc}/webhooks[/{id}]`, bearer `pw-access*`): `acc_pwfail` is
 * refused (400), a PATCH of `hook_pwgone` is a 404 and of `hook_pwbad` a 400; else they work.
 * `pw-num-secret` (basic auth): a 500 whose error description is a number.
 */

export type RzpRequest = { method: string; path: string; query: string; body: unknown; authOk: boolean }

type Refund = { id: string; entity: 'refund'; amount: number; currency: string; payment_id: string; receipt: string | null; notes: Record<string, string> | unknown[]; status: string }

export const FAKE_KEY_ID = 'rzp_test_pwfake'
export const FAKE_KEY_SECRET = 'pw-fake-secret'
export const FAKE_WEBHOOK_SECRET = 'pw-fake-hook'

export function startRazorpayFake() {
  const log: RzpRequest[] = []
  const refunds = new Map<string, Refund[]>()
  let next = 1
  const auth = `Basic ${Buffer.from(`${FAKE_KEY_ID}:${FAKE_KEY_SECRET}`).toString('base64')}`
  // outside-pay: the live twin of the test key passes too; `pw-down-secret` answers 503, `pw-blank-secret` a bare 500.
  const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`
  const json = (status: number, body: unknown) => Response.json(body, { status })
  const refused = () => json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'Refused by the parity fake', source: 'business', reason: 'pw_fake' } })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const text = req.method === 'GET' ? '' : await req.text()
      let body: unknown = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = text
      }
      const authOk = req.headers.get('authorization') === auth || req.headers.get('authorization') === basic('rzp_live_pwfake', FAKE_KEY_SECRET)
      log.push({ method: req.method, path: url.pathname, query: url.search, body, authOk })
      const oauth = oauthRoute(req.method, url.pathname, body, req.headers.get('authorization'))
      if (oauth) return oauth
      if (req.headers.get('authorization') === basic(FAKE_KEY_ID, 'pw-num-secret')) return json(500, { error: { code: 'SERVER_ERROR', description: 7 } })
      if (req.headers.get('authorization') === basic(FAKE_KEY_ID, 'pw-down-secret')) return json(503, { error: { code: 'SERVER_ERROR', description: 'Razorpay is down (parity fake)' } })
      if (req.headers.get('authorization') === basic(FAKE_KEY_ID, 'pw-blank-secret')) return new Response('', { status: 500 })
      if (!authOk) return json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' } })
      if (url.pathname === '/v1/orders' && req.method === 'GET') return json(200, { entity: 'collection', count: 0, items: [] })
      // billing2: UPI AutoPay (platform keys). Plans and subscriptions get numbered ids; a plan
      // whose item name holds `pwfail` is refused; cancelling `sub_pwfail…` is refused.
      if (url.pathname === '/v1/plans' && req.method === 'POST') {
        const b = (body ?? {}) as { item?: { name?: string } }
        if (String(b.item?.name ?? '').includes('pwfail')) return refused()
        return json(200, { id: `plan_pw_${next++}`, entity: 'plan' })
      }
      if (url.pathname === '/v1/subscriptions' && req.method === 'POST') {
        const n = next++
        return json(200, { id: `sub_pw_${n}`, entity: 'subscription', status: 'created', short_url: `https://rzp.io/i/pw${n}` })
      }
      const sc = /^\/v1\/subscriptions\/([^/]+)\/cancel$/.exec(url.pathname)
      if (sc && req.method === 'POST') {
        if ((sc[1] ?? '').startsWith('sub_pwfail')) return refused()
        return json(200, { id: sc[1], entity: 'subscription', status: 'cancelled' })
      }
      const m = /^\/v1\/payments\/([^/]+)\/(refunds|refund|capture)$/.exec(url.pathname)
      if (!m) return json(404, { error: { code: 'BAD_REQUEST_ERROR', description: 'The requested URL was not found on the server.' } })
      const [, pay, what] = m as unknown as [string, string, string]
      if (what === 'refunds' && req.method === 'GET') {
        const items = refunds.get(pay) ?? []
        return json(200, { entity: 'collection', count: items.length, items })
      }
      if (req.method !== 'POST') return json(405, { error: { description: 'method' } })
      if (pay.startsWith('pay_pwfail')) return refused()
      const b = (body ?? {}) as { amount?: number; currency?: string; receipt?: string; notes?: Record<string, string> }
      if (what === 'refund') {
        const r: Refund = {
          id: `rfnd_pw_${next++}`,
          entity: 'refund',
          amount: Number(b.amount),
          currency: 'INR',
          payment_id: pay,
          receipt: b.receipt ?? null,
          notes: b.notes ?? [],
          status: pay.startsWith('pay_pwpend') ? 'pending' : 'processed',
        }
        refunds.set(pay, [...(refunds.get(pay) ?? []), r])
        return json(200, r)
      }
      return json(200, { id: pay, entity: 'payment', amount: Number(b.amount), currency: b.currency ?? 'INR', status: 'captured', captured: true })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    log,
    /** A refund Razorpay already has (a retry after a lost reply). */
    seedRefund(pay: string, r: Omit<Refund, 'entity' | 'payment_id' | 'currency'>) {
      refunds.set(pay, [...(refunds.get(pay) ?? []), { ...r, entity: 'refund', payment_id: pay, currency: 'INR' }])
    },
    stop: () => server.stop(true),
  }
}

/** outside-pay: the OAuth token endpoint and the account webhooks (see the header). */
function oauthRoute(method: string, path: string, body: unknown, auth: string | null): Response | null {
  const json = (status: number, v: unknown) => Response.json(v, { status })
  const b = (body ?? {}) as Record<string, unknown>
  if (path === '/token' && method === 'POST') {
    if (b.client_id !== 'pw-oauth-client' || b.client_secret !== 'pw-oauth-secret') return json(401, { error: 'invalid_client', error_description: 'Unknown client (parity fake)' })
    const tokens = (access: string, account: unknown, expires: unknown = 7_776_000) => ({
      access_token: access,
      token_type: 'Bearer',
      expires_in: expires,
      public_token: `rzp_${b.mode === 'live' ? 'live' : 'test'}_oauth_pw`,
      refresh_token: 'pw-refresh',
      razorpay_account_id: account,
    })
    if (b.grant_type === 'authorization_code') {
      if (b.code === 'pw-code') return json(200, tokens('pw-access', 'acc_pw'))
      if (b.code === 'pw-code-hookfail') return json(200, tokens('pw-access', 'acc_pwfail'))
      if (b.code === 'pw-code-odd') return json(200, tokens('pw-access', 'acc_pw', '3600'))
      return json(400, { error: 'invalid_grant', error_description: 'Code expired (parity fake)' })
    }
    if (b.grant_type === 'refresh_token' && b.refresh_token === 'pw-refresh') return json(200, tokens('pw-access-2', 'acc_pw'))
    return json(400, { error: { description: 'Refresh token expired (parity fake)' } })
  }
  const m = /^\/v2\/accounts\/([^/]+)\/webhooks(?:\/([^/]+))?$/.exec(path)
  if (!m) return null
  if (!auth?.startsWith('Bearer pw-access')) return json(401, { error: { description: 'Bad token (parity fake)' } })
  const [, account, hook] = m
  if (account === 'acc_pwfail') return json(400, { error: { description: 'Webhook refused (parity fake)' } })
  if (method === 'PATCH') {
    if (hook === 'hook_pwgone') return json(404, { error: { description: 'not found' } })
    if (hook === 'hook_pwbad') return json(400, { error: { description: 'Bad webhook update (parity fake)' } })
    return json(200, { id: hook, url: b.url, events: b.events })
  }
  if (method === 'POST' && !hook) return json(200, { id: 'hook_pw_new', url: b.url, active: true })
  return json(405, { error: { description: 'method' } })
}
