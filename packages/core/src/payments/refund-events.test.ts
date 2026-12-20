/** SOURCE OF TRUTH: refund event tests — WHAT: a refund made on the gateway's dashboard writes one `refund.created`, an admin refund that settles later writes one `refund.settled` and no second `refund.created`, and a failed refund or a repeated webhook writes nothing more / WHY: these rows message the shopper, issue credit notes and take back points, so each refund must be heard exactly once */
import { createDb, order, outboxEvent, payment, refund, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { PaymentProvider, WebhookEvent } from '@commerce/payments'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { refundPayment } from '../order/refund'
import { syncPendingRefunds } from './refund-sync'
import { handlePaymentWebhook } from './webhook'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** A gateway whose refunds are accepted as pending; its webhooks are the JSON of an event. */
const gateway: PaymentProvider = {
  id: 'razorpay',
  label: 'Razorpay',
  async createPayment() {
    throw new Error('unused')
  },
  async confirm() {
    throw new Error('unused')
  },
  async fetchStatus() {
    throw new Error('unused')
  },
  async refund() {
    return { providerRefundId: 'rf_1', status: 'pending' as const }
  },
  async fetchRefundStatus() {
    return 'processed' as const
  },
  parseWebhook({ rawBody }) {
    const { eventId, ...event } = JSON.parse(rawBody) as WebhookEvent & { eventId: string }
    return { ok: true, eventId, event }
  },
}

async function seedPaid() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  if (!s) throw new Error('seed')
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 1,
      status: 'open',
      subtotalPaise: 1000,
      totalPaise: 1000,
      paymentMethod: 'razorpay',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
    })
    .returning()
  if (!o) throw new Error('seed')
  const [p] = await owner
    .insert(payment)
    .values({
      storeId: s.id,
      orderId: o.id,
      provider: 'razorpay',
      providerRef: 'ref_1',
      providerPaymentId: 'pay_1',
      status: 'captured',
      amountPaise: 1000,
    })
    .returning()
  if (!p) throw new Error('seed')
  return { storeId: s.id, orderId: o.id, paymentId: p.id }
}

const deliver = (
  storeId: string,
  type: 'refund.processed' | 'refund.failed',
  providerRefundId: string,
  eventId: string,
) =>
  withStore(app, storeId, (tx) =>
    handlePaymentWebhook({ storeId, tx }, gateway, {
      rawBody: JSON.stringify({
        type,
        providerRef: 'ref_1',
        providerRefundId,
        amountPaise: 400,
        orderId: null,
        raw: {},
        eventId,
      }),
      headers: {},
    }),
  )

/** Each refund outbox row as `type:refundId`. */
async function refundEvents() {
  const rows = await owner.select().from(outboxEvent)
  return rows
    .filter((r) => r.type.startsWith('refund.'))
    .map((r) => `${r.type}:${(r.payload as { refundId: string }).refundId}`)
}

const makeRefund = (t: { storeId: string; paymentId: string }) =>
  withStore(app, t.storeId, (tx) =>
    refundPayment({ storeId: t.storeId, tx }, gateway, {
      paymentId: t.paymentId,
      amountPaise: 400,
    }),
  )

it('a refund made on the gateway dashboard writes refund.created once', async () => {
  const t = await seedPaid()
  await deliver(t.storeId, 'refund.processed', 'rf_dash', 'e1')
  await deliver(t.storeId, 'refund.processed', 'rf_dash', 'e1')
  await deliver(t.storeId, 'refund.processed', 'rf_dash', 'e2')
  const [r] = await owner.select().from(refund)
  expect(await refundEvents()).toEqual([`refund.created:${r?.id}`])
})

it('our own refund that settles by webhook writes refund.settled once, never refund.created', async () => {
  const t = await seedPaid()
  const r = await makeRefund(t)
  await deliver(t.storeId, 'refund.processed', 'rf_1', 'e1')
  await deliver(t.storeId, 'refund.processed', 'rf_1', 'e2')
  expect(await refundEvents()).toEqual([`refund.settled:${r?.id}`])
})

it('two settles at the same time write it once', async () => {
  const t = await seedPaid()
  const r = await makeRefund(t)
  await Promise.all([
    deliver(t.storeId, 'refund.processed', 'rf_1', 'e1'),
    deliver(t.storeId, 'refund.processed', 'rf_1', 'e2'),
  ])
  expect(await refundEvents()).toEqual([`refund.settled:${r?.id}`])
})

it('the daily status check settles it the same way, and the webhook after it adds nothing', async () => {
  const t = await seedPaid()
  const r = await makeRefund(t)
  await owner.update(refund).set({ createdAt: new Date(Date.now() - 2 * 3_600_000) })
  await syncPendingRefunds(app, t.storeId, [gateway])
  await deliver(t.storeId, 'refund.processed', 'rf_1', 'e1')
  expect(await refundEvents()).toEqual([`refund.settled:${r?.id}`])
})

it('a refund that fails writes nothing', async () => {
  const t = await seedPaid()
  await makeRefund(t)
  await deliver(t.storeId, 'refund.failed', 'rf_1', 'e1')
  expect(await refundEvents()).toEqual([])
})
