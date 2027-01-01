/**
 * The payment buttons (step 8): Rust's plan (`POST checkout/pay-plan`, writes nothing) and Rust's
 * write (`POST checkout/pay`) against the TypeScript core, in the TEST database.
 *
 * Orders are placed with core's `GatewayDouble` (a fake gateway: nothing leaves this machine).
 * Each retry step asks Rust's plan first, then runs core's `retryPayment` and compares with the
 * storefront's own `comparePayPlan` (apps/storefront/src/lib/storefront-rs/pay-compare.ts). The
 * write steps run Rust's `pay` on one order and core on a twin, and compare the rows. A double
 * tap (two writes at once) must make one attempt. Confirm checks only the paths that never reach
 * the gateway: a missing or bad Razorpay handler signature.
 *
 * Run like place.parity.test.ts (RS_BIN=<built storefront-rs>).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import {
  cart,
  cartLine,
  createDb,
  customer,
  customerSession,
  inventoryLevel,
  order,
  orderNote,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { recordShopperPaid } from '../../../../packages/core/src/order/checkout-draft'
import { placeOrderAndPay } from '../../../../packages/core/src/order/place-order'
import { cancelOrder } from '../../../../packages/core/src/order/status'
import { PaymentNotRetryable, retryPayment } from '../../../../packages/core/src/payments/attempts'
import { GatewayDouble } from '../../../../packages/core/src/payments/gateway-double.test-util'
import { orderViewToken } from '../../../../packages/core/src/preorder/balance-link'
import { RazorpayProvider } from '../../../../packages/payments-razorpay/src/razorpay'
import { comparePayPlan, type PayPlan } from '../../../storefront/src/lib/storefront-rs/pay-compare'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4631)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = 'rs-parity-secret-not-real'
const KEY_SECRET = 'rzp-test-key-secret-not-real'

let rust: ChildProcess | null = null
const tally = { plans: 0, writes: 0, mismatches: 0 }

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: SECRET,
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
  console.log(`PAY PARITY ${JSON.stringify(tally)}`)
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore(slug = 'w') {
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: slug,
      apps: { installed: ['razorpay'] },
      payments: {
        enabled: ['razorpay', 'cod'],
        providers: {
          razorpay: { keyId: 'rzp_test_x', keySecret: KEY_SECRET, webhookSecret: 'whsec-not-real' },
        },
      },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p?.id as string, title: 'Black', pricePaise: 10000 })
    .returning()
  await owner
    .insert(inventoryLevel)
    .values({ storeId: s.id, variantId: v?.id as string, onHand: 50 })
  return { storeId: s.id, variantId: v?.id as string }
}

/** One order placed through the fake gateway; `fail` makes its first attempt fail. */
async function placed(s: { storeId: string; variantId: string }, fail = false) {
  const gw = new GatewayDouble()
  gw.failNext = fail
  const [c] = await owner.insert(cart).values({ storeId: s.storeId }).returning()
  await owner.insert(cartLine).values({
    storeId: s.storeId,
    cartId: c?.id as string,
    variantId: s.variantId,
    quantity: 1,
    unitPricePaise: 10000,
  })
  const r = await placeOrderAndPay(app, s.storeId, { cartId: c?.id as string, paymentProvider: gw })
  const [o] = await owner.select().from(order).where(eq(order.id, r.orderId))
  return {
    orderId: r.orderId,
    number: o?.number as number,
    token: orderViewToken(r.orderId, SECRET),
  }
}

const attemptsOf = (orderId: string) =>
  owner.select().from(payment).where(eq(payment.orderId, orderId)).orderBy(asc(payment.attempt))

async function rs(
  path: 'pay-plan' | 'pay',
  storeId: string,
  body: Record<string, unknown>,
  session?: string,
) {
  const res = await fetch(`${BASE}/checkout/${path}`, {
    method: 'POST',
    headers: {
      'x-store-id': storeId,
      'content-type': 'application/json',
      ...(session ? { cookie: `wc_customer=${session}` } : {}),
    },
    body: JSON.stringify(body),
  })
  if (res.status === 501) return { fallback: res.headers.get('x-rs-fallback') ?? '501' } as const
  expect(res.status).toBe(200)
  return (await res.json()) as PayPlan & Record<string, unknown>
}

/** Plan first, then core's retryPayment; the compare must find nothing. */
async function retryStep(storeId: string, o: { orderId: string; number: number; token: string }) {
  tally.plans++
  const startedAt = new Date()
  const plan = (await rs('pay-plan', storeId, {
    action: 'retry',
    number: o.number,
    viewToken: o.token,
  })) as PayPlan
  const refused = await withStore(app, storeId, (tx) => retryPayment({ storeId, tx }, o.orderId))
    .then(() => null)
    .catch((e: unknown) => {
      if (e instanceof PaymentNotRetryable) return e.message
      throw e
    })
  const rows = await attemptsOf(o.orderId)
  const diffs = comparePayPlan(plan, {
    action: 'retry',
    orderId: o.orderId,
    attempts: rows.map((r) => ({ ...r, amountPaise: Number(r.amountPaise) })),
    startedAt,
  })
  if (diffs.length) tally.mismatches++
  expect(diffs).toEqual([])
  return { plan, refused }
}

describe('retry', () => {
  it('plans a new attempt after a failed one, as core makes it', async () => {
    const s = await seedStore()
    const o = await placed(s, true)
    const { plan } = await retryStep(s.storeId, o)
    expect(plan.create).toMatchObject({
      attempt: 2,
      provider: 'gw',
      idempotencyKey: `${o.orderId}:2`,
    })
  })

  it('plans a reuse while an attempt is open, and a refusal once paid or cancelled', async () => {
    const s = await seedStore()
    const open = await placed(s)
    expect((await retryStep(s.storeId, open)).plan.reuse?.attempt).toBe(1)

    const paid = await placed(s, true)
    await owner.update(order).set({ checkoutPaidAt: new Date() }).where(eq(order.id, paid.orderId))
    const r = await retryStep(s.storeId, paid)
    expect(r.plan.refused).toBe('already paid')
    expect(r.refused).toContain('already paid')

    const gone = await placed(s, true)
    await withStore(app, s.storeId, (tx) => cancelOrder({ storeId: s.storeId, tx }, gone.orderId))
    expect((await retryStep(s.storeId, gone)).plan.refused).toBe('cancelled')
  })

  it('stops after ten failed tries in an hour', async () => {
    const s = await seedStore()
    const o = await placed(s, true)
    for (let i = 2; i <= 10; i++)
      await owner.insert(payment).values({
        storeId: s.storeId,
        orderId: o.orderId,
        provider: 'gw',
        providerRef: `ref_${i}`,
        status: 'failed',
        amountPaise: 10000,
        attempt: i,
        idempotencyKey: `${o.orderId}:${i}`,
      })
    expect((await retryStep(s.storeId, o)).plan.refused).toBe('too many failed payments')
  })

  it('opens nothing for a stranger; the signed-in owner and the token both get in', async () => {
    const s = await seedStore()
    const o = await placed(s, true)
    const other = await placed(s, true)
    const stranger = await rs('pay-plan', s.storeId, {
      action: 'retry',
      number: o.number,
      viewToken: other.token,
    })
    expect(stranger).toEqual({ access: false })
    expect(await rs('pay-plan', s.storeId, { action: 'retry', number: o.number })).toEqual({
      access: false,
    })
    const [c] = await owner
      .insert(customer)
      .values({ storeId: s.storeId, email: 'asha@example.com' })
      .returning()
    const token = 'parity_session_token_0123456789'
    await owner.insert(customerSession).values({
      storeId: s.storeId,
      customerId: c?.id as string,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    // Not theirs yet: the session alone opens nothing, and a customer id in the body is ignored.
    expect(
      await rs(
        'pay-plan',
        s.storeId,
        { action: 'retry', number: o.number, customerId: c?.id },
        token,
      ),
    ).toEqual({ access: false })
    await owner.update(order).set({ customerId: c?.id }).where(eq(order.id, o.orderId))
    expect(
      await rs('pay-plan', s.storeId, { action: 'retry', number: o.number, customerId: c?.id }),
    ).toEqual({ access: false })
    const mine = await rs('pay-plan', s.storeId, { action: 'retry', number: o.number }, token)
    expect(mine.create?.attempt).toBe(2)
  })

  it('writes the attempt core would write, and a double tap writes one', async () => {
    const s = await seedStore()
    const a = await placed(s, true)
    const b = await placed(s, true)
    tally.writes++
    const [one, two] = await Promise.all([
      rs('pay', s.storeId, { action: 'retry', number: a.number, viewToken: a.token }),
      rs('pay', s.storeId, { action: 'retry', number: a.number, viewToken: a.token }),
    ])
    const kinds = [one, two].map((r) => (r.create ? 'create' : r.reuse ? 'reuse' : 'other')).sort()
    expect(kinds).toEqual(['create', 'reuse'])
    await withStore(app, s.storeId, (tx) => retryPayment({ storeId: s.storeId, tx }, b.orderId))
    const pick = (rows: Awaited<ReturnType<typeof attemptsOf>>, id: string) =>
      rows.map((r) => ({
        attempt: r.attempt,
        status: r.status,
        provider: r.provider,
        amountPaise: Number(r.amountPaise),
        key: r.idempotencyKey?.replace(id, 'O'),
        ref: r.providerRef.replace(id, 'O'),
        purpose: r.purpose,
        multiCapture: r.multiCapture,
      }))
    const ra = pick(await attemptsOf(a.orderId), a.orderId)
    const rb = pick(await attemptsOf(b.orderId), b.orderId)
    if (JSON.stringify(ra) !== JSON.stringify(rb)) tally.mismatches++
    expect(ra).toEqual(rb)
    expect(ra).toHaveLength(2)
  })
})

describe("I've paid", () => {
  it('records the same note and session as core, once', async () => {
    const s = await seedStore()
    const twins = [await placed(s), await placed(s)]
    for (const t of twins) {
      await owner
        .update(order)
        .set({ status: 'draft', draftSource: 'checkout', paymentMethod: 'manual' })
        .where(eq(order.id, t.orderId))
      await owner
        .update(payment)
        .set({ provider: 'manual', status: 'pending' })
        .where(eq(payment.orderId, t.orderId))
    }
    const [a, b] = twins as [(typeof twins)[0], (typeof twins)[0]]
    const plan = await rs('pay-plan', s.storeId, {
      action: 'shopper-paid',
      number: a.number,
      viewToken: a.token,
      utr: ' 4123-ab/99 ',
    })
    expect(plan.record?.utr).toBe('4123-ab99')
    tally.writes++
    expect(
      (
        await rs('pay', s.storeId, {
          action: 'shopper-paid',
          number: a.number,
          viewToken: a.token,
          utr: ' 4123-ab/99 ',
        })
      ).recorded,
    ).toBe(true)
    expect(
      await withStore(app, s.storeId, (tx) =>
        recordShopperPaid({ storeId: s.storeId, tx }, b.orderId, ' 4123-ab/99 '),
      ),
    ).toBe(true)
    const again = await rs('pay', s.storeId, {
      action: 'shopper-paid',
      number: a.number,
      viewToken: a.token,
      utr: 'x',
    })
    expect(again).toMatchObject({ recorded: false, skip: 'already said' })
    const look = async (id: string) => {
      const [p] = await owner.select().from(payment).where(eq(payment.orderId, id))
      const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
      const paid = (
        p?.checkoutSession as { shopperPaid?: { utr: string | null; at: string } } | null
      )?.shopperPaid
      return {
        utr: paid?.utr,
        at: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(paid?.at ?? ''),
        notes: notes.map((n) => [n.body, n.author]),
      }
    }
    expect(await look(a.orderId)).toEqual(await look(b.orderId))
  })
})

describe('confirm', () => {
  it('fails a bad Razorpay signature and keeps a missing one pending, as core does', async () => {
    const s = await seedStore()
    const o = await placed(s)
    await owner
      .update(payment)
      .set({ provider: 'razorpay', providerRef: 'order_rzp_1' })
      .where(eq(payment.orderId, o.orderId))
    const rzp = new RazorpayProvider({
      keyId: 'rzp_test_x',
      keySecret: KEY_SECRET,
      webhookSecret: 'whsec-not-real',
    })
    const bad = {
      razorpay_payment_id: 'pay_1',
      razorpay_order_id: 'order_rzp_1',
      razorpay_signature: 'f'.repeat(64),
    }
    const good = {
      ...bad,
      razorpay_signature: createHmac('sha256', KEY_SECRET)
        .update('order_rzp_1|pay_1')
        .digest('hex'),
    }
    for (const [c, want] of [
      [bad, 'failed'],
      [{ razorpay_payment_id: 'pay_1' }, 'pending'],
    ] as const) {
      const plan = (await rs('pay-plan', s.storeId, {
        action: 'confirm',
        providerRef: 'order_rzp_1',
        confirmation: c,
      })) as PayPlan
      const ts = await rzp.confirm('order_rzp_1', c)
      expect(ts.status).toBe(want)
      expect(comparePayPlan(plan, { action: 'confirm', status: ts.status })).toEqual([])
    }
    // A good signature only means "ask Razorpay": no status from the browser.
    const ok = await rs('pay-plan', s.storeId, {
      action: 'confirm',
      providerRef: 'order_rzp_1',
      confirmation: good,
    })
    expect(ok).toMatchObject({ signature: 'ok', ask: 'pay_1' })
    expect(ok.status).toBeUndefined()
    expect(JSON.stringify(ok)).not.toContain(KEY_SECRET)
  })
})
