/**
 * Payment webhook parity: the same signed gateway posts through the TypeScript worker route
 * (`paymentWebhooks` in apps/worker/src/payments.ts, the real Hono app, unmocked: registries,
 * decryption, `handlePaymentWebhook`, `applyPaymentStatus`, recompute, refunds) and through the
 * Rust route (`/rs/actions/webhooks/payments/<provider>/<store>`), each on its own fresh copy of
 * the same fixture (fixed ids) in the TEST database. After each scenario the answers and every
 * row the webhook can touch (payment, order, order_note, outbox_event, payment_event, refund,
 * app_installation) must be equal; timestamps compare as set / not set, new row ids as "new".
 *
 * Where Rust answers 501 (a step it does not port) nothing may have been written by it.
 * No gateway is called: every post is signed here with made-up keys. Snapmint's posts go to Rust
 * only (the TS adapter would call Snapmint's order status API).
 *
 *   RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx vitest run --maxWorkers=1 \
 *     --config apps/storefront-rs/tools/actions_parity/vitest.config.mts webhooks.parity
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import {
  appInstallation,
  cart,
  createDb,
  order,
  orderLine,
  orderNote,
  orderReplacement,
  outboxEvent,
  payment,
  paymentEvent,
  product,
  refund,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMemoryRateLimitStore } from '../../../../packages/core/src/rate-limit/memory-store'
import { encryptSecret } from '../../../../packages/core/src/secrets'
import { paymentWebhooks } from '../../../worker/src/payments'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_WEBHOOK_PORT ?? 4635)
/** Made up for this run only; both sides get the same one. */
const SECRET = 'rs-webhook-parity-settings-secret'

let rust: ChildProcess | null = null
const tally = { scenarios: 0, posts: 0, rows: 0, fallbacks: 0, mismatches: 0 }
const report: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      SETTINGS_SECRET: SECRET,
      SETTINGS_SECRET_PREVIOUS: '',
      RS_ALLOW_UNSIGNED: '1',
      TRUSTED_PROXY: 'cloudflare',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`WEBHOOK PARITY ${JSON.stringify(tally)}`)
  for (const l of report) console.log(l)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${report.join('\n')}\nTALLY ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

// ---------- fixture (fixed ids) ----------

const S = '11111111-1111-4111-8111-111111111111'
const S_BARE = '11111111-1111-4111-8111-222222222222'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORDER = {
  open: id(101),
  draft: id(102),
  cancelled: id(103),
  balance: id(104),
  cod: id(105),
  paid: id(106),
  usd: id(107),
  keyed: id(108),
  packed: id(109),
  cashfree: id(110),
  decentro: id(111),
  velocity: id(112),
  qr: id(113),
  replaced: id(114),
  imported: id(115),
  returned: id(116),
}
const PAY = Object.fromEntries(Object.entries(ORDER).map(([k, v]) => [k, v.replace('-8000-', '-9000-')])) as Record<keyof typeof ORDER, string>
const CART = id(900)
const FIXED = new Set<string>([S, S_BARE, CART, ...Array.from({ length: 20 }, (_, i) => id(800 + i)), ...Object.values(ORDER), ...Object.values(PAY), id(901), id(902), id(903), id(950), id(951)])

const RZP_HOOK = 'whsec_parity'
const CF_KEY = 'cf_parity_secret'
const DC_HOOK = 'dc-parity-hook'
const VEL_HOOK = 'vel-parity-hook'
const SM = { merchantToken: 'sm-token', merchantKey: 'sm-key' }
const VEL_REF = `o1042_${ORDER.velocity.replace(/-/g, '')}_1_119900`

async function seed() {
  const enc = (v: string) => encryptSecret(v, SECRET)
  await owner.insert(store).values([
    {
      id: S,
      slug: 'rsw',
      name: 'RSW',
      apps: { installed: ['razorpay', 'cashfree', 'decentro', 'velocity', 'snapmint'] },
      payments: {
        enabled: ['cod', 'razorpay', 'razorpay_upi', 'cashfree', 'decentro'],
        providers: {
          razorpay: { keyId: 'rzp_test_parity', keySecret: enc('rzp-key-secret'), webhookSecret: enc(RZP_HOOK) },
          cashfree: { appId: 'cf_app', secretKey: enc(CF_KEY), mode: 'test' },
          decentro: { clientId: 'dc', clientSecret: enc('dcs'), consumerUrn: 'URN123', webhookSecret: enc(DC_HOOK) },
          // Switched off, keys kept: its webhook still answers (started payments).
          velocity: { merchantId: 'MID', apiKey: 'k', apiSecret: enc('s'), webhookSecret: enc(VEL_HOOK) },
          snapmint: { merchantId: '1234', merchantKey: enc(SM.merchantKey), merchantToken: enc(SM.merchantToken), mode: 'test' },
        },
        inactive: { velocity: ['velocity'] },
      },
    },
    // A store without the apps: every post refused.
    { id: S_BARE, slug: 'rsb', name: 'RSB', payments: { enabled: ['razorpay'], providers: { razorpay: { keyId: 'rzp_test_b', keySecret: 'x', webhookSecret: enc(RZP_HOOK) } } } },
  ])
  const base = { storeId: S, subtotalPaise: 269900, totalPaise: 269900, status: 'open' as const, paymentMethod: 'razorpay', cartId: CART }
  let n = 1000
  const orders = [
    { id: ORDER.open, ...base },
    { id: ORDER.draft, ...base, status: 'draft' as const, draftSource: 'checkout' },
    { id: ORDER.cancelled, ...base, status: 'cancelled' as const },
    { id: ORDER.balance, ...base, balanceDuePaise: 200000, depositPaise: 69900, paymentStatus: 'partially_paid' as const, checkoutPaidAt: new Date() },
    { id: ORDER.cod, ...base, paymentMethod: 'cod', codVerification: 'pending' as const, tags: ['cod-unconfirmed', 'vip'] },
    { id: ORDER.paid, ...base, paymentStatus: 'paid' as const, checkoutPaidAt: new Date() },
    { id: ORDER.usd, ...base, presentmentCurrency: 'USD', presentmentTotalMinor: 2999 },
    { id: ORDER.keyed, ...base },
    { id: ORDER.packed, ...base, paymentMethod: 'manual', cartId: null },
    { id: ORDER.cashfree, ...base, paymentMethod: 'cashfree' },
    { id: ORDER.decentro, ...base, paymentMethod: 'decentro' },
    { id: ORDER.velocity, ...base, paymentMethod: 'velocity', totalPaise: 119900, subtotalPaise: 119900 },
    { id: ORDER.qr, ...base, paymentMethod: 'razorpay_upi' },
    { id: ORDER.replaced, ...base },
    { id: ORDER.imported, ...base, importedFrom: 'shopify', importMeta: { financialStatus: 'pending' } },
    { id: ORDER.returned, ...base },
  ].map((o, i) => ({ number: n++, ...o, cartId: o.cartId === null ? null : id(800 + i) }))
  await owner.insert(cart).values(orders.filter((o) => o.cartId).map((o) => ({ id: o.cartId as string, storeId: S })))
  await owner.insert(order).values(orders)
  await owner.insert(product).values({ id: id(950), storeId: S, handle: 'mouse', title: 'Mouse', status: 'active' })
  await owner.insert(variant).values({ id: id(951), storeId: S, productId: id(950), title: 'Black', pricePaise: 269900 })
  await owner.insert(orderLine).values(
    orders.map((o) => ({
      storeId: S,
      orderId: o.id,
      variantId: id(951),
      title: 'Mouse',
      quantity: 1,
      unitPricePaise: o.totalPaise,
      fulfilledQuantity: o.id === ORDER.packed ? 1 : 0,
    })),
  )
  const pay = (k: keyof typeof ORDER, over: Partial<typeof payment.$inferInsert> = {}) => ({
    id: PAY[k],
    storeId: S,
    orderId: ORDER[k],
    provider: 'razorpay',
    providerRef: `order_${k}`,
    status: 'pending' as const,
    amountPaise: 269900,
    idempotencyKey: `${ORDER[k]}:1`,
    ...over,
  })
  await owner.insert(payment).values([
    pay('open'),
    pay('draft'),
    pay('cancelled'),
    pay('balance', { amountPaise: 200000, purpose: 'balance', multiCapture: true, idempotencyKey: `${ORDER.balance}:b1` }),
    { ...pay('balance'), id: id(901), status: 'captured' as const, amountPaise: 69900, multiCapture: true, providerRef: 'order_deposit', idempotencyKey: null },
    pay('cod'),
    pay('paid', { status: 'captured', providerPaymentId: 'pay_paid' }),
    pay('usd', { currency: 'USD', amountMinor: 2999 }),
    pay('keyed', { providerRef: `attempt_${ORDER.keyed}:1` }),
    pay('packed', { provider: 'razorpay' }),
    pay('cashfree', { provider: 'cashfree', providerRef: 'o7_cf_1' }),
    pay('decentro', { provider: 'decentro', providerRef: 'DTX1' }),
    pay('velocity', { provider: 'velocity', providerRef: 'VEL-ORDER-1', amountPaise: 119900, idempotencyKey: `${ORDER.velocity}:1` }),
    pay('qr', { provider: 'razorpay_upi', providerRef: 'qr_parity' }),
    pay('replaced'),
    pay('imported'),
    pay('returned', { error: 'The shopper went back to checkout without paying (declined): bank said no', attempt: 1 }),
    { ...pay('returned'), id: id(902), attempt: 2, provider: 'cod', providerRef: 'cod_2', idempotencyKey: `${ORDER.returned}:2`, error: null },
  ])
  await owner.insert(refund).values({ id: id(903), storeId: S, orderId: ORDER.paid, paymentId: PAY.paid, amountPaise: 1000, status: 'pending', providerRefundId: 'rfnd_ours' })
  await owner.insert(orderReplacement).values({ storeId: S, orderId: ORDER.replaced, replacesOrderId: ORDER.imported })
}

// ---------- posts ----------

type Post = { provider: string; store?: string; body: string; headers: Record<string, string>; label: string }
const hmacHex = (k: string, b: string) => createHmac('sha256', k).update(b).digest('hex')

function rzp(label: string, body: unknown, opts: { secret?: string; store?: string; provider?: string; tamper?: boolean } = {}): Post {
  const raw = JSON.stringify(body)
  const sig = hmacHex(opts.secret ?? RZP_HOOK, raw)
  return { label, provider: opts.provider ?? 'razorpay', store: opts.store, body: opts.tamper ? raw.replace('2699', '1699') : raw, headers: { 'x-razorpay-signature': sig } }
}
const rpay = (over: Record<string, unknown>) => ({ id: 'pay_1', amount: 269900, currency: 'INR', status: 'captured', notes: {}, ...over })
const captured = (ref: string, over: Record<string, unknown> = {}) => ({ event: 'payment.captured', payload: { payment: { entity: rpay({ order_id: ref, ...over }) } } })
const authorized = (ref: string, over: Record<string, unknown> = {}) => ({ event: 'payment.authorized', payload: { payment: { entity: rpay({ order_id: ref, status: 'authorized', ...over }) } } })
const failed = (ref: string, over: Record<string, unknown> = {}) => ({
  event: 'payment.failed',
  payload: { payment: { entity: rpay({ order_id: ref, status: 'failed', error_description: 'Payment declined by bank', error_reason: 'payment_failed', ...over }) } },
})
const refundEv = (event: string, ref: string, rid: string, amount: number) => ({
  event,
  payload: { refund: { entity: { id: rid, amount, currency: 'INR' } }, payment: { entity: rpay({ id: 'pay_paid', order_id: ref }) } },
})

function cf(label: string, body: unknown): Post {
  const raw = JSON.stringify(body)
  const ts = String(Date.now())
  const sig = createHmac('sha256', CF_KEY).update(`${ts}${raw}`).digest('base64')
  return { label, provider: 'cashfree', body: raw, headers: { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts } }
}
const dc = (label: string, body: unknown, token = DC_HOOK): Post => ({ label, provider: 'decentro', body: JSON.stringify(body), headers: { 'x-webhook-token': token } })
const vel = (label: string, body: unknown): Post => {
  const raw = JSON.stringify(body)
  return { label, provider: 'velocity', body: raw, headers: { 'x-velocity-signature': hmacHex(VEL_HOOK, raw) } }
}
function sm(label: string, f: Record<string, string>, good = true): Post {
  const hash = createHash('sha512')
    .update([SM.merchantToken, f.status, f.order_id, f.order_value, f.full_name, f.email, SM.merchantKey].join('|'))
    .digest('hex')
  return { label, provider: 'snapmint', body: JSON.stringify({ ...f, checksum_hash: good ? hash : 'b'.repeat(128) }), headers: {} }
}

const cards = { method: 'card', fee: 6372, tax: 972, card: { type: 'credit', network: 'Visa', international: false } }

/** Each scenario runs on a fresh fixture, both sides. */
const SCENARIOS: { name: string; posts: Post[]; rustOnly?: boolean }[] = [
  { name: 'capture with card fees, then the same event again', posts: [rzp('captured', captured('order_open', cards)), rzp('again', captured('order_open', cards))] },
  { name: 'authorized then captured', posts: [rzp('authorized', authorized('order_open')), rzp('captured', captured('order_open', { id: 'pay_2' }))] },
  { name: 'underpaid capture is kept, not applied', posts: [rzp('underpaid', captured('order_open', { amount: 100 }))] },
  { name: 'failed then captured', posts: [rzp('failed', failed('order_open')), rzp('captured', captured('order_open', { id: 'pay_3' }))] },
  { name: 'failed after captured is ignored', posts: [rzp('captured', captured('order_open')), rzp('failed', failed('order_open', { id: 'pay_4' }))] },
  { name: 'capture on a cancelled order: refund needed', posts: [rzp('captured', captured('order_cancelled'))] },
  { name: 'balance of a deposit pre-order', posts: [rzp('captured', captured('order_balance', { amount: 200000 }))] },
  { name: 'COD order paid online', posts: [rzp('captured', captured('order_cod'))] },
  { name: 'second capture on a paid order', posts: [rzp('captured', captured('order_paid', { id: 'pay_x2' }))] },
  { name: 'capture in dollars, then underpaid dollars', posts: [rzp('usd underpaid', captured('order_usd', { amount: 2000, currency: 'USD', base_amount: 168000 })), rzp('usd', captured('order_usd', { id: 'pay_u', amount: 2999, currency: 'USD', base_amount: 251916, base_currency: 'INR', fee: 7000, tax: 1000 }))] },
  { name: 'rupee report for a dollar payment', posts: [rzp('inr for usd', captured('order_usd', { amount: 269900 }))] },
  { name: 'attempt found by its key, reference filled in', posts: [rzp('captured', captured('order_gw_keyed', { notes: { idempotencyKey: `${ORDER.keyed}:1` } }))] },
  { name: 'packed order: paid and fulfilled', posts: [rzp('captured', captured('order_packed'))] },
  { name: 'late payment of a try the shopper came back from', posts: [rzp('captured', captured('order_returned'))] },
  { name: 'unknown attempt: stored, not applied', posts: [rzp('captured', captured('order_nobody'))] },
  { name: 'ignored event', posts: [rzp('ignored', { event: 'subscription.charged', payload: {} })] },
  { name: 'refunds: ours processed, ours failed, dashboard part refund, too much', posts: [
    rzp('ours processed', refundEv('refund.processed', 'order_paid', 'rfnd_ours', 1000)),
    rzp('dashboard', refundEv('refund.processed', 'order_paid', 'rfnd_dash', 50000)),
    rzp('dashboard rest capped', refundEv('refund.processed', 'order_paid', 'rfnd_dash2', 300000)),
    rzp('ours failed', refundEv('refund.failed', 'order_paid', 'rfnd_ours', 1000)),
  ] },
  { name: 'UPI QR credited (on Razorpay URL) and closed', posts: [
    rzp('qr credited', { event: 'qr_code.credited', payload: { qr_code: { entity: { id: 'qr_parity', status: 'active', payment_amount: 269900, notes: {} } }, payment: { entity: rpay({ id: 'pay_qr', method: 'upi', order_id: null }) } } }),
    rzp('qr closed via its own URL', { event: 'qr_code.closed', payload: { qr_code: { entity: { id: 'qr_parity', status: 'closed', close_reason: 'on_demand', payment_amount: 269900, payments_amount_received: 0 } } } }, { provider: 'razorpay_upi' }),
  ] },
  { name: 'refusals', posts: [
    rzp('bad signature', captured('order_open'), { secret: 'nope' }),
    rzp('tampered', captured('order_open'), { tamper: true }),
    rzp('unknown store', captured('order_open'), { store: '99999999-9999-4999-8999-999999999999' }),
    rzp('store without the app', captured('order_open'), { store: S_BARE }),
    rzp('not a uuid', captured('order_open'), { store: 'abc' }),
    rzp('unknown provider', captured('order_open'), { provider: 'paypal' }),
    rzp('cod has no webhook', captured('order_open'), { provider: 'cod' }),
  ] },
  { name: 'Cashfree success, charges, failed', posts: [
    cf('success', { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'o7_cf_1', order_tags: { idempotencyKey: `${ORDER.cashfree}:1` } }, payment: { cf_payment_id: 998877, payment_amount: 2699, payment_group: 'credit_card', payment_method: { card: { card_network: 'visa', card_country: 'IN' } } } } }),
    cf('charges', { type: 'PAYMENT_CHARGES_WEBHOOK', data: { order: { order_id: 'o7_cf_1' }, payment: { cf_payment_id: 998877 }, charges_details: { service_charge: 50.12, service_tax: 9.02 } } }),
    cf('failed later', { type: 'PAYMENT_FAILED_WEBHOOK', data: { order: { order_id: 'o7_cf_1' }, payment: { cf_payment_id: 1, payment_message: 'Insufficient funds' } } }),
    cf('null body', null),
  ] },
  { name: 'Decentro success with acknowledgement; bad token', posts: [
    dc('success', { decentro_txn_id: 'DTX1', transaction_status: 'SUCCESS', consumer_urn: 'URN123', reference_id: `${ORDER.decentro}-1`, paid_amount: 2699, original_callback_txn_id: 'CB1' }),
    dc('again', { decentro_txn_id: 'DTX1', transaction_status: 'SUCCESS', consumer_urn: 'URN123', reference_id: `${ORDER.decentro}-1`, paid_amount: 2699, original_callback_txn_id: 'CB1' }),
    dc('bad token', { decentro_txn_id: 'DTX1', transaction_status: 'SUCCESS', consumer_urn: 'URN123' }, 'wrong'),
  ] },
  { name: 'Velocity (switched off, keys kept) success by our order id', posts: [vel('success', { event: 'payments.success', data: { payment_id: 'vp_1', order_id: VEL_REF } })] },
  { name: 'draft: failed is applied', posts: [rzp('failed', failed('order_draft'))] },
  // Rust hands these to the worker (501, nothing written): the TS answer is shown, not compared.
  { name: 'draft: capture converts the draft (fallback)', posts: [rzp('captured', captured('order_draft'))] },
  { name: 'replacement link (fallback)', posts: [rzp('captured', captured('order_replaced'))] },
  { name: 'imported order (fallback)', posts: [rzp('captured', captured('order_imported'))] },
  { name: 'Snapmint: checksum checked in Rust, confirm falls back', rustOnly: true, posts: [
    sm('good checksum', { status: 'success', order_id: 'SMO1', order_value: '2699', full_name: 'A B', email: 'a@b.in' }),
    sm('bad checksum', { status: 'success', order_id: 'SMO1', order_value: '2699', full_name: 'A B', email: 'a@b.in' }, false),
  ] },
]

// ---------- running and comparing ----------

let ipSeq = 0
async function sendRust(p: Post) {
  ipSeq += 1
  const r = await fetch(`http://127.0.0.1:${PORT}/rs/actions/webhooks/payments/${p.provider}/${p.store ?? S}`, {
    method: 'POST',
    body: p.body,
    headers: { ...p.headers, 'cf-connecting-ip': `10.9.${ipSeq >> 8}.${ipSeq & 255}` },
  })
  return { status: r.status, body: await r.text(), fallback: r.headers.get('x-rs-fallback') }
}

async function sendTs(p: Post, limiter: ReturnType<typeof createMemoryRateLimitStore>) {
  const r = await paymentWebhooks(app, SECRET, limiter).request(`/webhooks/payments/${p.provider}/${p.store ?? S}`, {
    method: 'POST',
    body: p.body,
    headers: p.headers,
  })
  return { status: r.status, body: await r.text(), fallback: null as string | null }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function norm(v: unknown): unknown {
  if (v instanceof Date) return 'set'
  if (typeof v === 'string' && UUID.test(v)) return FIXED.has(v.toLowerCase()) ? v.toLowerCase() : 'new'
  if (Array.isArray(v)) return v.map(norm)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]))
  return v
}

async function snapshot() {
  const t = {
    payment: await owner.select().from(payment),
    order: await owner.select().from(order),
    order_note: await owner.select().from(orderNote),
    outbox_event: await owner.select().from(outboxEvent),
    payment_event: await owner.select().from(paymentEvent),
    refund: await owner.select().from(refund),
    app_installation: await owner.select().from(appInstallation),
  }
  const out: Record<string, string[]> = {}
  for (const [k, rows] of Object.entries(t)) {
    out[k] = rows
      .map((r) => {
        const row = norm(r) as Record<string, unknown>
        // A database error's words differ by driver (drizzle wraps it as "Failed query: ..."):
        // a failed event compares as "has an error".
        if (k === 'payment_event' && row.status === 'failed' && row.error) row.error = 'database error'
        return JSON.stringify(row)
      })
      .sort()
  }
  return out
}

const countRows = (s: Record<string, string[]>) => Object.values(s).reduce((n, r) => n + r.length, 0)
const jsonOrText = (b: string) => {
  try {
    return JSON.parse(b)
  } catch {
    return b
  }
}

describe('payment webhooks: TS worker vs Rust', () => {
  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      tally.scenarios += 1
      await resetDb(owner)
      await seed()
      const before = await snapshot()
      const rustAnswers = []
      let fellBack = false
      for (const p of sc.posts) {
        const a = await sendRust(p)
        rustAnswers.push(a)
        if (a.status === 501 && !sc.rustOnly) {
          fellBack = true
          break
        }
      }
      const rustRows = await snapshot()
      if (fellBack) {
        tally.fallbacks += 1
        // Nothing from the fallen-back post may stay; earlier posts in the scenario may have written.
        if (rustAnswers.length === 1) expect(rustRows).toEqual(before)
      }
      if (sc.rustOnly) {
        report.push(`${sc.name}: rust ${rustAnswers.map((a) => `${a.status}${a.fallback ? ` (${a.fallback})` : ''}`).join(', ')}`)
        expect(rustAnswers.map((a) => a.status)).toEqual([501, 400])
        expect(rustRows).toEqual(before)
        tally.posts += rustAnswers.length
        return
      }
      await resetDb(owner)
      await seed()
      const limiter = createMemoryRateLimitStore()
      const tsAnswers = []
      for (const p of sc.posts.slice(0, rustAnswers.length)) tsAnswers.push(await sendTs(p, limiter))
      const tsRows = await snapshot()
      tally.posts += rustAnswers.length
      if (fellBack) {
        const last = tsAnswers.at(-1)
        report.push(`${sc.name}: rust 501 (${rustAnswers.at(-1)?.fallback}); TS ${last?.status} ${last?.body.slice(0, 120)}`)
        // The steps before the fallback still compare.
        for (let i = 0; i < rustAnswers.length - 1; i++) {
          expect(rustAnswers[i]?.status).toBe(tsAnswers[i]?.status)
        }
        return
      }
      tally.rows += countRows(tsRows)
      const answers = rustAnswers.map((a, i) => ({
        post: sc.posts[i]?.label,
        rust: [a.status, jsonOrText(a.body)],
        ts: [tsAnswers[i]?.status, jsonOrText(tsAnswers[i]?.body ?? '')],
      }))
      const same = isDeepStrictEqual(rustRows, tsRows) && answers.every((a) => isDeepStrictEqual(a.rust, a.ts))
      if (!same) tally.mismatches += 1
      report.push(`${sc.name}: ${same ? 'same' : 'DIFFERENT'} (${answers.map((a) => `${a.post} ${a.ts[0]}`).join(', ')})`)
      for (const a of answers) expect(a.rust, `${sc.name} / ${a.post}`).toEqual(a.ts)
      for (const k of Object.keys(tsRows)) expect(rustRows[k], `${sc.name} / ${k}`).toEqual(tsRows[k])
    })
  }
})
