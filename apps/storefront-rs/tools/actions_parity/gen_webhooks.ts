/**
 * Prints the payment webhook parity cases for `src/actions/webhooks.rs`: each body (the TS
 * tests' samples plus edge cases), signed or not, through the TS adapter's `parseWebhook`, with
 * its answer (`raw` left out). Made-up secrets only; nothing is sent anywhere.
 *   bun apps/storefront-rs/tools/actions_parity/gen_webhooks.ts
 */
import { createHmac } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { RazorpayProvider } from '../../../../packages/payments-razorpay/src/razorpay'
import { VelocityProvider } from '../../../../packages/payments-velocity/src/velocity'
import { CashfreeProvider } from '../../../../packages/payments-cashfree/src/cashfree'
import { DecentroProvider } from '../../../../packages/payments-decentro/src/decentro'
import { snapmintChecksum } from '../../../../packages/payments-snapmint/src/checksum'
import { SnapmintProvider } from '../../../../packages/payments-snapmint/src/snapmint'
import { decryptSecret, encryptSecret } from '../../../../packages/core/src/secrets'

const RZP_SECRET = 'whsec_test'
const VEL_SECRET = 'test-webhook-secret'
const rzp = new RazorpayProvider({ keyId: 'rzp_test_offline', keySecret: 'offline-secret', webhookSecret: RZP_SECRET })
const vel = new VelocityProvider(
  { merchantId: 'MID_TEST', apiKey: 'k', apiSecret: 's', webhookSecret: VEL_SECRET, emiType: 'pay_in_3', mode: 'test' },
  (() => {
    throw new Error('no network')
  }) as unknown as typeof fetch,
)
const hmac = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex')

type Case = { provider: string; label: string; secret: string; rawBody: string; headers: Record<string, string>; expected: unknown; nowMs?: number; config?: Record<string, string> }
const cases: Case[] = []

function strip(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const { raw: _raw, ...rest } = v as Record<string, unknown>
    return Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, strip(x)]))
  }
  return v
}

function rzpCase(label: string, body: unknown, headers: 'sign' | Record<string, string> = 'sign', extra: Record<string, string> = {}) {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const h = headers === 'sign' ? { 'x-razorpay-signature': hmac(RZP_SECRET, rawBody), ...extra } : headers
  cases.push({ provider: 'razorpay', label, secret: RZP_SECRET, rawBody, headers: h, expected: JSON.parse(JSON.stringify(strip(rzp.parseWebhook({ rawBody, headers: h })))) })
}

function velCase(label: string, body: unknown, headers: 'sign' | 'upper' | Record<string, string> = 'sign') {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const sig = hmac(VEL_SECRET, rawBody)
  const h = headers === 'sign' ? { 'x-velocity-signature': sig } : headers === 'upper' ? { 'x-velocity-signature': ` ${sig.toUpperCase()} ` } : headers
  cases.push({ provider: 'velocity', label, secret: VEL_SECRET, rawBody, headers: h, expected: JSON.parse(JSON.stringify(strip(vel.parseWebhook({ rawBody, headers: h })))) })
}

const pay = (over: Record<string, unknown> = {}) => ({
  id: 'pay_123',
  order_id: 'order_abc',
  amount: 269900,
  status: 'captured',
  notes: { orderId: '01a0-order', idempotencyKey: '01a0-order:1' },
  ...over,
})
const captured = { event: 'payment.captured', payload: { payment: { entity: pay() } } }

rzpCase('captured (test sample)', captured, 'sign', { 'x-razorpay-event-id': 'evt_1' })
rzpCase('missing signature', captured, {})
rzpCase('tampered body', JSON.stringify(captured).replace('269900', '1'), { 'x-razorpay-signature': hmac(RZP_SECRET, JSON.stringify(captured)) })
rzpCase('invalid json', '{"event":', 'sign')
rzpCase('captured card with fees', {
  event: 'payment.captured',
  payload: { payment: { entity: pay({ method: 'card', fee: 6372, tax: 972, card: { type: 'credit', network: 'MasterCard', international: false, sub_type: 'business' } }) } },
})
rzpCase('captured upi bank', { event: 'payment.captured', payload: { payment: { entity: pay({ method: 'upi', fee: 0, tax: 0, bank: 'HDFC', international: false }) } } })
rzpCase('captured in dollars', {
  event: 'payment.captured',
  payload: { payment: { entity: pay({ amount: 2999, currency: 'usd', base_amount: 251916, base_currency: 'INR', method: 'card', fee: 7557.6, tax: 1152.3, card: { type: 'debit', network: 'Visa', international: true } }) } },
})
rzpCase('captured method unknown, notes []', { event: 'payment.captured', payload: { payment: { entity: pay({ method: 'crypto', notes: [] }) } } })
rzpCase('captured no order (rogue)', { event: 'payment.captured', payload: { payment: { entity: pay({ order_id: null }) } } })
rzpCase('authorized', { event: 'payment.authorized', payload: { payment: { entity: pay({ status: 'authorized', currency: 'INR' }) } } })
rzpCase('failed with reason', {
  event: 'payment.failed',
  payload: { payment: { entity: pay({ status: 'failed', error_description: ' Payment blocked as website does not match ', error_reason: 'payment_risk_check_failed', error_code: 'BAD_REQUEST_ERROR' }) } },
})
rzpCase('failed code only', { event: 'payment.failed', payload: { payment: { entity: pay({ status: 'failed', error_code: 'GATEWAY_ERROR' }) } } })
rzpCase('failed nothing', { event: 'payment.failed', payload: { payment: { entity: pay({ status: 'failed' }) } } })
rzpCase('refund processed', { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', amount: 1000, payment_id: 'pay_123' } }, payment: { entity: pay({ currency: 'INR' }) } } })
rzpCase('refund processed no payment', { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_2', amount: 500, payment_id: 'pay_x', currency: 'usd' } } } })
rzpCase('refund failed', { event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_3', amount: 500, payment_id: 'pay_x' } }, payment: { entity: pay() } } })
const qr = (over: Record<string, unknown> = {}) => ({ id: 'qr_1', status: 'closed', image_url: 'https://x', payment_amount: 269900, payments_amount_received: 0, close_reason: 'on_demand', notes: { orderId: 'o-qr', idempotencyKey: 'o-qr:1' }, ...over })
rzpCase('qr credited', { event: 'qr_code.credited', payload: { qr_code: { entity: qr({ status: 'active' }) }, payment: { entity: pay({ order_id: null, method: 'upi', notes: {} }) } } })
rzpCase('qr closed unpaid', { event: 'qr_code.closed', payload: { qr_code: { entity: qr() } } })
rzpCase('qr closed no reason', { event: 'qr_code.closed', payload: { qr_code: { entity: qr({ close_reason: null }) } } })
rzpCase('qr closed paid', { event: 'qr_code.closed', payload: { qr_code: { entity: qr({ payments_amount_received: 269900 }) } } })
rzpCase('unknown event', { event: 'subscription.charged', payload: {} })
rzpCase('no entity: event id header', { event: 'order.paid', payload: {} }, 'sign', { 'x-razorpay-event-id': 'evt_9' })
rzpCase('no entity, no header', { payload: {} })

const ORDER_UUID = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0'
const OUR_ID = `o1042_${ORDER_UUID.replace(/-/g, '')}_2_119900`
velCase('success, our id (test sample)', { event: 'payments.success', data: { payment_id: 'pay_9', order_id: OUR_ID, status: 'success' } })
velCase('success, upper-case signature with spaces', { event: 'payments.success', data: { payment_id: 'pay_9', order_id: OUR_ID } }, 'upper')
velCase('no signature', { event: 'payments.success', data: { order_id: OUR_ID } }, {})
velCase('bad signature', { event: 'payments.success', data: { order_id: OUR_ID } }, { 'x-velocity-signature': 'abc' })
velCase('success, velocity id only', { event: 'payments.success', data: { payment_id: 'pay_9', order_id: 'VEL-ORDER-77' } })
velCase('success, no payment id', { event: 'payments.success', data: { order_id: `d_${ORDER_UUID.replace(/-/g, '')}_10_500` } })
velCase('failed', { event: 'payments.failed', data: { payment_id: 'pay_9', order_id: OUR_ID } })
velCase('failed, velocity id, no payment', { event: 'payments.failed', data: { order_id: 'VEL-1' } })
velCase('other event', { event: 'payments.pending', data: { order_id: OUR_ID } })
velCase('no event name', { data: { order_id: OUR_ID } })
velCase('no order id', { event: 'payments.success', data: { payment_id: 'p' } })
velCase('array body', [1, 2])
velCase('invalid json', 'nope')
velCase('numeric order id', { event: 'payments.failed', data: { order_id: 12345, payment_id: 9 } })

// ---------- Cashfree (Date.now fixed so the replay window is the same in Rust) ----------
const NOW = 1_766_570_000_000
const realNow = Date.now
Date.now = () => NOW
const CF_SECRET = 'cf_test_secret'
const cf = new CashfreeProvider({ appId: 'cf_test_app', secretKey: CF_SECRET, mode: 'test' })
const cfSign = (ts: string, body: string) => createHmac('sha256', CF_SECRET).update(`${ts}${body}`).digest('base64')
function run(fn: () => unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(strip(fn())))
  } catch {
    return { throws: true }
  }
}
function cfCase(label: string, body: unknown, headers: 'sign' | Record<string, string> = 'sign', ts = String(NOW)) {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const h = headers === 'sign' ? { 'x-webhook-signature': cfSign(ts, rawBody), 'x-webhook-timestamp': ts } : headers
  cases.push({ provider: 'cashfree', label, secret: CF_SECRET, rawBody, headers: h, nowMs: NOW, expected: run(() => cf.parseWebhook({ rawBody, headers: h })) })
}
const cfOrder = { order_id: 'o7_1a2b3c4d_1', order_amount: 2699, order_currency: 'INR', order_tags: { orderId: '01a0-order', orderNumber: '7', idempotencyKey: '01a0-order:1' } }
const cfPay = (over: Record<string, unknown> = {}) => ({ cf_payment_id: 998877, payment_status: 'SUCCESS', payment_amount: 2699, payment_currency: 'INR', payment_message: 'ok', payment_group: 'upi', ...over })
cfCase('success (test sample)', { type: 'PAYMENT_SUCCESS_WEBHOOK', event_time: '2026-01-01T00:00:00+05:30', data: { order: cfOrder, payment: cfPay(), customer_details: {} } })
cfCase('success seconds timestamp', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: cfOrder, payment: cfPay() } }, 'sign', String(NOW / 1000))
cfCase('success credit card corporate abroad', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: cfOrder, payment: cfPay({ payment_amount: 26.99, payment_group: 'credit_card', payment_method: { card: { card_network: 'VISA', card_sub_type: 'C', card_country: 'us' } } }) } })
cfCase('success wallet app provider', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'o9' }, payment: cfPay({ cf_payment_id: '5', payment_group: 'wallet', payment_method: { app: { provider: 'paytm' } } }) } })
cfCase('success netbanking, unknown group', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: cfOrder, payment: cfPay({ payment_group: 'bnpl_x', payment_method: { netbanking: { netbanking_bank_name: 'HDFC' } } }) } })
cfCase('success no group', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: cfOrder, payment: cfPay({ payment_group: undefined }) } })
cfCase('success no payment', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: cfOrder } })
cfCase('type nested in data', { data: { type: 'PAYMENT_FAILED_WEBHOOK', order: { order_id: 'o7_1' }, payment: { cf_payment_id: 1, payment_message: 'Insufficient funds' } } })
cfCase('failed no message, no id', { type: 'PAYMENT_FAILED_WEBHOOK', data: { order: { order_id: 'o7_1' }, payment: { payment_status: 'FAILED' } } })
cfCase('charges', { type: 'PAYMENT_CHARGES_WEBHOOK', data: { order: cfOrder, payment: cfPay(), charges_details: { service_charge: 0.12, service_tax: 0.02, settlement_amount: 5.86 } } })
cfCase('charges no fee', { type: 'PAYMENT_CHARGES_WEBHOOK', data: { order: cfOrder, payment: cfPay(), charges_details: {} } })
cfCase('refund success', { type: 'REFUND_STATUS_WEBHOOK', data: { type: 'REFUND_STATUS_WEBHOOK', refund: { cf_refund_id: 42, cf_payment_id: 998877, refund_id: 'rf_1', order_id: 'o7_1', refund_amount: 100, refund_status: 'SUCCESS' } } })
cfCase('refund pending', { type: 'REFUND_STATUS_WEBHOOK', data: { refund: { cf_refund_id: 42, refund_id: 'rf_1', order_id: 'o7_1', refund_amount: 100, refund_status: 'PENDING' } } })
cfCase('refund cancelled', { type: 'REFUND_STATUS_WEBHOOK', data: { refund: { cf_refund_id: 43, refund_id: 'rf_2', order_id: 'o7_1', refund_amount: 100, refund_status: 'CANCELLED' } } })
cfCase('refund no status', { type: 'REFUND_STATUS_WEBHOOK', data: { refund: { cf_refund_id: 44 } } })
cfCase('user dropped', { type: 'PAYMENT_USER_DROPPED_WEBHOOK', data: {} })
cfCase('no type', { data: {} })
cfCase('numeric type', { type: 7 })
cfCase('null body', 'null')
cfCase('invalid json', '{"type":')
cfCase('missing signature', { type: 'X' }, {})
cfCase('bad signature', { type: 'X' }, { 'x-webhook-signature': 'abc', 'x-webhook-timestamp': String(NOW) })
cfCase('stale', { type: 'X' }, 'sign', String(NOW - 16 * 60_000))
cfCase('future', { type: 'X' }, 'sign', String(NOW + 16 * 60_000))
cfCase('timestamp not digits', { type: 'X' }, 'sign', '17665x0000000')
Date.now = realNow

// ---------- Decentro ----------
const DC = { clientId: 'cid', clientSecret: 'cs', consumerUrn: 'URN123', mode: 'test' as const, webhookSecret: 'dc-hook' }
const dc = new DecentroProvider(DC)
function dcCase(label: string, body: unknown, headers: Record<string, string> = { 'x-webhook-token': 'dc-hook' }, cfg = DC) {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const p = cfg === DC ? dc : new DecentroProvider(cfg)
  cases.push({ provider: 'decentro', label, secret: cfg.webhookSecret ?? '', config: { consumerUrn: cfg.consumerUrn }, rawBody, headers, expected: run(() => p.parseWebhook({ rawBody, headers })) })
}
const ORDER_ID = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0'
const dcOk = { amount: 26.99, attempt_decentro_txn_id: 'ATT1', callback_txn_id: 'CB2', consumer_urn: 'URN123', decentro_txn_id: 'DTX1', original_callback_txn_id: 'CB1', paid_amount: 26.99, reference_id: `${ORDER_ID}-1`, transaction_attempt_status: 'SUCCESS', transaction_status: 'SUCCESS', transaction_status_description: 'Payment Request is successful' }
dcCase('success (test sample)', dcOk)
dcCase('success bearer', dcOk, { authorization: 'Bearer dc-hook' })
dcCase('bearer lower-case', dcOk, { authorization: 'bearer   dc-hook' })
dcCase('bad token', dcOk, { 'x-webhook-token': 'nope' })
dcCase('missing token', dcOk, {})
dcCase('no secret configured', dcOk, { 'x-webhook-token': 'dc-hook' }, { ...DC, webhookSecret: undefined as unknown as string })
dcCase('other account', { ...dcOk, consumer_urn: 'URN9' })
dcCase('not a callback', { foo: 1 })
dcCase('invalid json', '{')
dcCase('amount as string, no paid', { ...dcOk, paid_amount: undefined, amount: '12.345', original_callback_txn_id: '' })
dcCase('failed', { ...dcOk, transaction_status: 'FAILURE', transaction_attempt_status: 'FAILED', error_key_description: 'Payer declined', original_callback_txn_id: undefined, callback_txn_id: undefined })
dcCase('expired no words', { decentro_txn_id: 'DTX2', transaction_status: 'expired', consumer_urn: 'URN123', reference_id: 'no-dash-here' })
dcCase('hold', { ...dcOk, transaction_attempt_status: 'HOLD' })
dcCase('auto refunded', { ...dcOk, attempt_action: 'auto_refunded' })
dcCase('pending', { ...dcOk, transaction_status: 'PENDING', reference_id: '-1' })
dcCase('status not a string', { ...dcOk, transaction_status: 5 })

// ---------- Snapmint ----------
const SM = { merchantId: '1234', merchantKey: 'mkey', merchantToken: 'mtoken', mode: 'live' as const }
const sm = new SnapmintProvider(SM)
function smCase(label: string, fields: Record<string, unknown> | string, sign: 'sign' | 'none' | ((f: Record<string, unknown>) => string) = 'sign') {
  let rawBody: string
  if (typeof fields === 'string') rawBody = fields
  else {
    const t = (v: unknown) => (v === null || v === undefined ? '' : String(v))
    const hash = sign === 'none' ? undefined : typeof sign === 'function' ? sign(fields) : snapmintChecksum(SM, { status: t(fields.status), orderId: t(fields.order_id), orderValue: t(fields.order_value), fullName: t(fields.full_name), email: t(fields.email) })
    rawBody = JSON.stringify({ ...fields, checksum_hash: hash })
  }
  cases.push({ provider: 'snapmint', label, secret: SM.merchantToken, config: { merchantKey: SM.merchantKey }, rawBody, headers: {}, expected: run(() => sm.parseWebhook({ rawBody, headers: {} })) })
}
const smf = { status: 'success', order_id: 'ord1', order_value: '1000', full_name: 'A B', email: 'a@b.in', snapmint_id: 'SN1' }
smCase('success', smf)
smCase('failed with message', { ...smf, status: 'Failure', message: 'Declined', snapmint_id: null })
smCase('failed no message', { ...smf, status: 'cancelled' })
smCase('number value hashed as 10000.00', { ...smf, order_value: 10000 }, (f) => snapmintChecksum(SM, { status: String(f.status), orderId: String(f.order_id), orderValue: '10000.00', fullName: String(f.full_name), email: String(f.email) }))
smCase('value 99.5 hashed as 99.50', { ...smf, order_value: 99.5 }, (f) => snapmintChecksum(SM, { status: String(f.status), orderId: String(f.order_id), orderValue: '99.50', fullName: String(f.full_name), email: String(f.email) }))
smCase('upper-case hash', smf, (f) => snapmintChecksum(SM, { status: String(f.status), orderId: String(f.order_id), orderValue: String(f.order_value), fullName: String(f.full_name), email: String(f.email) }).toUpperCase())
smCase('wrong hash', smf, () => 'a'.repeat(128))
smCase('no hash', smf, 'none')
smCase('no order id', { ...smf, order_id: '' })
smCase('numeric order id', { ...smf, order_id: 77 })
smCase('array body', '[1]')
smCase('invalid json', 'x')

const out = new URL('./webhook-cases.json', import.meta.url)
writeFileSync(out, `${JSON.stringify(cases, null, 1)}\n`)
console.log(`${cases.length} cases -> ${out.pathname}`)

// ---------- secrets written by the TS encryptor ----------
const secretCases = [
  { label: 'v2 current key', secret: 'k-current', previous: [] as string[], plain: 'whsec_live_1', blob: encryptSecret('whsec_live_1', 'k-current') },
  { label: 'v2 previous key', secret: 'k-new', previous: ['k-old'], plain: 'unicode ₹ secret', blob: encryptSecret('unicode ₹ secret', 'k-old') },
  { label: 'v2 empty plain', secret: 'k', previous: [], plain: '', blob: encryptSecret('', 'k') },
  { label: 'wrong key', secret: 'k-other', previous: [], plain: null, blob: encryptSecret('x', 'k-current') },
  { label: 'tampered', secret: 'k-current', previous: [], plain: null, blob: `${encryptSecret('abc', 'k-current').slice(0, -2)}AA` },
  { label: 'garbage', secret: 'k', previous: [], plain: null, blob: 'v3.x.y' },
]
const checked = secretCases.map((c) => {
  let plain: string | null = null
  try {
    plain = decryptSecret(c.blob, c.secret, c.previous)
  } catch {
    plain = null
  }
  return { ...c, plain }
})
writeFileSync(new URL('./secret-cases.json', import.meta.url), `${JSON.stringify(checked, null, 1)}\n`)
