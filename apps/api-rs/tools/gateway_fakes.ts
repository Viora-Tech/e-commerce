/**
 * Local fakes of the refund calls of Cashfree, Snapmint, Velocity and Decentro (one server per
 * side; every gateway's `<NAME>_BASE_URL` points at it). Made-up keys only. The payment's own
 * reference picks the answer, so TS and api-rs always get the same one:
 *
 * Cashfree   POST /orders/{ref}/refunds, GET /orders/{ref}/refunds/{id}
 *   cf_ok   SUCCESS;  cf_pend PENDING;  cf_dup HTTP 409, the GET finds it (same amount)
 *   cf_fail HTTP 400, the GET answers 404
 * Snapmint   POST /v1/merchants/orders/refund_order, GET /v1/merchants/orders/refund_status
 *   sm_ok completed;  sm_pend pending;  sm_dup { status: 'Error', code: 'SNM0020' } with a 200,
 *   the status call lists it;  sm_rej rejected (TS throws after the call)
 * Velocity   POST /merchant/api/orders/{id}/initiate-refund
 *   vl_ok refund_uuid;  vl_nouuid no uuid;  vl_fail { success: false }
 * Decentro   POST /v3/payments/upi/refund, GET /v3/payments/transaction/status
 *   dc_ok REFUNDED;  dc_pend PENDING;  dc_dup FAILURE error_duplicate_reference_id, then REFUNDED
 *   dc_fail REFUND_FAILED
 */
export type GwRequest = { method: string; path: string; query: string; body: unknown; headers: Record<string, string> }

export const GW_KEYS = {
  cashfree: { appId: 'pw-cf-app', secretKey: 'pw-cf-secret' },
  snapmint: { merchantId: 'pw-sm-mid', merchantKey: 'pw-sm-key', merchantToken: 'pw-sm-token' },
  velocity: { merchantId: 'pw-vl-mid', apiKey: 'pw-vl-key', apiSecret: 'pw-vl-secret', webhookSecret: 'pw-vl-hook' },
  decentro: { clientId: 'pw-dc-id', clientSecret: 'pw-dc-secret', consumerUrn: 'pw-dc-urn' },
}

/** Headers kept in the log: the auth ones (so a missing key shows), nothing else. */
const KEEP = ['x-client-id', 'x-client-secret', 'x-api-version', 'authorization', 'x-merchant-id', 'client_id', 'client_secret']

export function startGatewayFakes() {
  const log: GwRequest[] = []
  const json = (body: unknown, status = 200) => Response.json(body, { status })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req, srv) {
      const url = new URL(req.url)
      // cf-hang: drop the connection after 1 s idle for every caller (the in-process TS fetch did
      // not hit Bun's default 10 s limit before its own 15 s timeout, while api-rs did).
      if (req.headers.get('x-client-id') === 'cf-hang') srv.timeout(req, 1)
      const text = req.method === 'GET' ? '' : await req.text()
      let body: unknown = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = text
      }
      const headers: Record<string, string> = {}
      for (const k of KEEP) {
        const v = req.headers.get(k)
        if (v !== null) headers[k] = v
      }
      // outside-pay: a "Test connection" probe names a random order id; logged without it.
      const probe = (t: string) => t.replace(/connection-test-[0-9a-z]+/g, 'connection-test-*')
      log.push({ method: req.method, path: probe(url.pathname), query: probe(url.search), body, headers })
      const b = (body ?? {}) as Record<string, unknown>
      const p = url.pathname
      const tested = testConnection(p, req.headers)
      if (tested) return tested
      // Cashfree
      let m = /^\/orders\/([^/]+)\/refunds(?:\/([^/]+))?$/.exec(p)
      if (m) {
        const ref = m[1] ?? ''
        if (req.method === 'GET') {
          return ref === 'cf_dup' ? json({ cf_refund_id: 98765, refund_id: m[2], refund_amount: 12.5, refund_status: 'SUCCESS' }) : json({ message: 'refund not found' }, 404)
        }
        if (ref === 'cf_dup') return json({ message: 'refund_id already exists', code: 'refund_already_exists' }, 409)
        if (ref === 'cf_fail') return json({ message: 'amount more than refundable', code: 'request_invalid' }, 400)
        return json({ cf_refund_id: '55501', refund_id: b.refund_id, refund_amount: b.refund_amount, refund_status: ref === 'cf_ok' ? 'SUCCESS' : 'PENDING' })
      }
      // Snapmint
      if (p === '/v1/merchants/orders/refund_order') {
        const order = String(b.order_id ?? '')
        if (order === 'sm_dup') return json({ status: 'Error', code: 'SNM0020', message: 'Duplicate merchant refund id' })
        const status = order === 'sm_ok' ? 'completed' : order === 'sm_rej' ? 'rejected' : 'pending'
        return json({ refund_id: 7001, merchant_refund_id: b.merchant_refund_id, refund_status: status })
      }
      if (p === '/v1/merchants/orders/refund_status') {
        const mid = url.searchParams.get('merchant_refund_id') ?? ''
        return json({ refund_array: [{ refund_id: 7002, merchant_refund_id: mid, refund_amount: '12.50', status: 'completed' }] })
      }
      // Velocity
      m = /^\/merchant\/api\/orders\/([^/]+)\/initiate-refund$/.exec(p)
      if (m) {
        const order = decodeURIComponent(m[1] ?? '')
        if (order === 'vl_fail') return json({ success: false, message: 'Refund not allowed' })
        return json({ success: true, data: order === 'vl_nouuid' ? {} : { refund_uuid: 'vr-uuid-1' } })
      }
      // Decentro
      if (p === '/v3/payments/upi/refund') {
        const txn = String(b.original_transaction_id ?? '')
        if (txn === 'dc_dup') return json({ api_status: 'FAILURE', response_key: 'error_duplicate_reference_id', message: 'Duplicate reference id' }, 400)
        const status = txn === 'dc_ok' ? 'REFUNDED' : txn === 'dc_fail' ? 'REFUND_FAILED' : 'PENDING'
        return json({ decentro_txn_id: 'DCTXN1', api_status: 'SUCCESS', data: { refund_status: status } })
      }
      if (p === '/v3/payments/transaction/status') {
        return json({ api_status: 'SUCCESS', data: { transaction_status: 'REFUNDED', request_decentro_txn_id: 'DCTXN0' } })
      }
      return json({ message: `gateway fake: no route ${req.method} ${p}` }, 404)
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, log, stop: () => server.stop(true) }
}

/**
 * outside-pay: the gateways' read-only "Test connection" probes, answered by the made-up key.
 * Cashfree `GET /orders/connection-test-*` by x-client-id: cf-good 404 (keys work), cf-bad 401,
 *   cf-down 503 text, cf-odd 500 with a message.
 * Snapmint `GET /v1/merchants/orders/order_status` by bearer token: sm-good 404 SNM0002, sm-bad 401
 *   SNM0001, sm-odd 200 with status "error", sm-down 502 empty.
 * Velocity `GET /merchant/api/orders/connection-test-*\/sessions` by API key: vl-good 404,
 *   vl-bad 401 with `error`, vl-down 500 `{}`.
 * Wave 2: cf-num / cf-list 500 with a message that is not text (TS shows `String(message)`), and
 *   cf-hang answers after 12 s (past its 1 s idle limit, `server.timeout`: the connection drops, so both
 *   sides show Bun's ECONNRESET words; if it does not drop, both see the 404).
 */
function testConnection(path: string, headers: Headers): Response | Promise<Response> | null {
  const json = (v: unknown, status: number) => Response.json(v, { status })
  if (/^\/orders\/connection-test-[0-9a-z]+$/.test(path)) {
    const id = headers.get('x-client-id')
    if (id === 'cf-good') return json({ message: 'order not found', code: 'order_not_found', type: 'invalid_request_error' }, 404)
    if (id === 'cf-bad') return json({ message: 'authentication Failed', code: 'request_failed', type: 'authentication_error' }, 401)
    if (id === 'cf-down') return new Response('upstream down', { status: 503 })
    if (id === 'cf-num') return json({ message: 42 }, 500)
    if (id === 'cf-list') return json({ message: ['a', null, 3] }, 500)
    if (id === 'cf-hang') return Bun.sleep(12_000).then(() => json({ message: 'order not found' }, 404))
    return json({ message: 'Something broke at the parity fake' }, 500)
  }
  if (path === '/v1/merchants/orders/order_status') {
    const auth = headers.get('authorization')
    if (auth === 'Bearer sm-good') return json({ status: 'Error', message: 'Order not found', code: 'SNM0002' }, 404)
    if (auth === 'Bearer sm-bad') return json({ status: 'Error', message: 'Unauthorized', code: 'SNM0001' }, 401)
    if (auth === 'Bearer sm-odd') return json({ status: 'error', message: 'Odd answer', code: 'X1' }, 200)
    return new Response('', { status: 502 })
  }
  if (/^\/merchant\/api\/orders\/connection-test-[0-9a-z]+\/sessions$/.test(path)) {
    const auth = headers.get('authorization') ?? ''
    const key = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString('utf8').split(':')[0]
    if (key === 'vl-good') return json({ success: false, message: 'Order not found' }, 404)
    if (key === 'vl-bad') return json({ success: false, error: 'Invalid credentials' }, 401)
    return json({}, 500)
  }
  return null
}
