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

type Case = { provider: string; label: string; secret: string; rawBody: string; headers: Record<string, string>; expected: unknown }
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

const out = new URL('./webhook-cases.json', import.meta.url)
writeFileSync(out, `${JSON.stringify(cases, null, 1)}\n`)
console.log(`${cases.length} cases -> ${out.pathname}`)
