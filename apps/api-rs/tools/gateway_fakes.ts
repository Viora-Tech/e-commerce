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
    async fetch(req) {
      const url = new URL(req.url)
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
      log.push({ method: req.method, path: url.pathname, query: url.search, body, headers })
      const b = (body ?? {}) as Record<string, unknown>
      const p = url.pathname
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
