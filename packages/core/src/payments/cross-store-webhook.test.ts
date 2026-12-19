/** SOURCE OF TRUTH: cross-store webhook tests
 * Regression for 10 Dec 2026: a Claw Gears checkout draft (#D15) was converted inside Waimers'
 * webhook transaction, took Waimers' order number (#2573) and its GST draft landed in Waimers'
 * queue. Two stores sharing one Razorpay account both receive every event. The transactions here
 * run on the owner login, which bypasses RLS like the misconfigured worker did, so only the
 * code's own store filters keep the stores apart.
 */
import { createDb, order, outboxEvent, payment, store, storeCounter, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { PaymentProvider } from '@commerce/payments'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { convertCheckoutDraft } from '../order/checkout-draft'
import { convertDraft } from '../order/drafts'
import { OrderStoreMismatch } from '../order/store-scope'
import { applyPaymentStatus } from './confirm'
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

/** One gateway account: both stores' webhook endpoints parse the same signed event. */
const sharedGateway: PaymentProvider = {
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
    throw new Error('unused')
  },
  parseWebhook() {
    return {
      ok: true,
      eventId: 'evt_shared',
      event: {
        type: 'payment.captured',
        providerRef: 'order_UAMMi0ODRgcdta',
        providerPaymentId: 'pay_UAMNlvlGeG7Jom',
        amountPaise: 39_900,
        orderId: null,
        raw: {},
      },
    }
  },
}

async function seed() {
  const [waimers] = await owner
    .insert(store)
    .values({ slug: 'waimers', name: 'Waimers', nextOrderNumber: 2573 })
    .returning()
  const [claw] = await owner
    .insert(store)
    .values({ slug: 'claw', name: 'Claw Gears', nextOrderNumber: 1051 })
    .returning()
  if (!waimers || !claw) throw new Error('seed')
  // Claw's unpaid checkout draft #D15 and its open Razorpay attempt.
  const [draft] = await owner
    .insert(order)
    .values({
      storeId: claw.id,
      number: -15,
      draftNumber: 15,
      status: 'draft',
      draftSource: 'checkout',
      subtotalPaise: 39_900,
      totalPaise: 39_900,
      paymentMethod: 'razorpay',
    })
    .returning()
  if (!draft) throw new Error('seed')
  await owner.insert(payment).values({
    storeId: claw.id,
    orderId: draft.id,
    provider: 'razorpay',
    providerRef: 'order_UAMMi0ODRgcdta',
    status: 'pending',
    amountPaise: 39_900,
  })
  return { waimersId: waimers.id, clawId: claw.id, draftId: draft.id }
}

const deliver = (db: typeof owner, storeId: string) =>
  withStore(db, storeId, (tx) =>
    handlePaymentWebhook({ storeId, tx }, sharedGateway, { rawBody: '{}', headers: {} }),
  )

const counter = async (storeId: string) => {
  const [c] = await owner
    .select({ value: storeCounter.value })
    .from(storeCounter)
    .where(and(eq(storeCounter.storeId, storeId), eq(storeCounter.name, 'order')))
  return c?.value ?? null
}

describe('one gateway account shared by two stores', () => {
  it("Waimers' webhook does not touch Claw's draft, even on a login that bypasses RLS", async () => {
    const { waimersId, draftId } = await seed()
    const r = await deliver(owner, waimersId)
    expect(r).toMatchObject({ ok: true, applied: false, capturedOrderId: null })

    const [o] = await owner.select().from(order).where(eq(order.id, draftId))
    expect(o).toMatchObject({ status: 'draft', number: -15 })
    const [p] = await owner.select().from(payment).where(eq(payment.orderId, draftId))
    expect(p?.status).toBe('pending')
    // Waimers' sequence was not used, and no order.paid went out under Waimers.
    expect(await counter(waimersId)).toBeNull()
    expect(
      await owner.select().from(outboxEvent).where(eq(outboxEvent.storeId, waimersId)),
    ).toEqual([])
  })

  it("Claw's webhook converts the draft with Claw's own next number, after Waimers saw it first", async () => {
    const { waimersId, clawId, draftId } = await seed()
    await deliver(owner, waimersId)
    // Stored for Waimers as processed; Claw's delivery of the same event is not a duplicate.
    const r = await deliver(owner, clawId)
    expect(r).toMatchObject({ ok: true, applied: true, duplicate: false, capturedOrderId: draftId })

    const [o] = await owner.select().from(order).where(eq(order.id, draftId))
    expect(o).toMatchObject({ storeId: clawId, status: 'open', number: 1051 })
    const paid = await owner.select().from(outboxEvent).where(eq(outboxEvent.type, 'order.paid'))
    expect(paid.map((e) => e.storeId)).toEqual([clawId])
    expect(await counter(waimersId)).toBeNull()
  })

  it('also works on the RLS app login', async () => {
    const { waimersId, clawId, draftId } = await seed()
    expect(await deliver(app, waimersId)).toMatchObject({ ok: true, applied: false })
    expect(await deliver(app, clawId)).toMatchObject({ ok: true, applied: true })
    const [o] = await owner.select().from(order).where(eq(order.id, draftId))
    expect(o?.number).toBe(1051)
  })
})

describe('store scope guard', () => {
  it("convertCheckoutDraft refuses another store's order instead of numbering it", async () => {
    const { waimersId, draftId } = await seed()
    await expect(
      withStore(owner, waimersId, (tx) =>
        convertCheckoutDraft({ storeId: waimersId, tx }, draftId),
      ),
    ).rejects.toBeInstanceOf(OrderStoreMismatch)
    const [o] = await owner.select().from(order).where(eq(order.id, draftId))
    expect(o?.number).toBe(-15)
    expect(await counter(waimersId)).toBeNull()
  })

  it("convertDraft refuses another store's order", async () => {
    const { waimersId, draftId } = await seed()
    await expect(
      withStore(owner, waimersId, (tx) => convertDraft({ storeId: waimersId, tx }, draftId)),
    ).rejects.toBeInstanceOf(OrderStoreMismatch)
  })

  it("applyPaymentStatus by payment id ignores another store's attempt", async () => {
    const { waimersId, draftId } = await seed()
    const [p] = await owner.select().from(payment).where(eq(payment.orderId, draftId))
    if (!p) throw new Error('seed')
    const r = await withStore(owner, waimersId, (tx) =>
      applyPaymentStatus(
        { storeId: waimersId, tx },
        { paymentId: p.id, status: 'captured', providerPaymentId: 'pay_x' },
      ),
    )
    expect(r).toBeNull()
    const [o] = await owner.select().from(order).where(eq(order.id, draftId))
    expect(o?.status).toBe('draft')
  })
})
