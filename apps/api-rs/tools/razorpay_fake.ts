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
      if (req.headers.get('authorization') === basic(FAKE_KEY_ID, 'pw-down-secret')) return json(503, { error: { code: 'SERVER_ERROR', description: 'Razorpay is down (parity fake)' } })
      if (req.headers.get('authorization') === basic(FAKE_KEY_ID, 'pw-blank-secret')) return new Response('', { status: 500 })
      if (!authOk) return json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' } })
      if (url.pathname === '/v1/orders' && req.method === 'GET') return json(200, { entity: 'collection', count: 0, items: [] })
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
