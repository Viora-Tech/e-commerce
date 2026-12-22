import { createDb, order, outboxEvent, payment, paymentEvent, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { PaymentProvider } from '@commerce/payments'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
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

/** A provider whose webhook parsing is scripted, so the pipeline is tested without a gateway. */
function scripted(
  events: Record<
    string,
    { eventId: string; providerRef: string; amountPaise?: number; idempotencyKey?: string }
  >,
): PaymentProvider {
  return {
    id: 'scripted',
    label: 'Scripted',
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
    parseWebhook({ rawBody, headers }) {
      if (headers.sig !== 'good') return { ok: false, reason: 'bad signature' }
      const e = events[rawBody]
      if (!e) return { ok: false, reason: 'unknown' }
      return {
        ok: true,
        eventId: e.eventId,
        event: {
          type: 'payment.captured',
          providerRef: e.providerRef,
          idempotencyKey: e.idempotencyKey,
          providerPaymentId: 'pay_1',
          amountPaise: e.amountPaise ?? 100,
          orderId: null,
          raw: { rawBody },
        },
      }
    },
  }
}

async function seedOrder() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  if (!s) throw new Error('seed')
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 1,
      status: 'open',
      subtotalPaise: 100,
      totalPaise: 100,
      paymentMethod: 'scripted',
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(payment).values({
    storeId: s.id,
    orderId: o.id,
    provider: 'scripted',
    providerRef: 'ref_1',
    status: 'pending',
    amountPaise: 100,
  })
  return { storeId: s.id, orderId: o.id }
}

describe('payment webhooks', () => {
  it('finds an attempt by its key and keeps the gateway reference already recorded', async () => {
    const { storeId, orderId } = await seedOrder()
    await owner
      .update(payment)
      .set({ idempotencyKey: `${orderId}:1` })
      .where(eq(payment.orderId, orderId))
    const p = scripted({
      captured: {
        eventId: 'evt_k',
        providerRef: 'our_merchant_id',
        idempotencyKey: `${orderId}:1`,
      },
    })
    const r = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
    )
    expect(r).toMatchObject({ ok: true, applied: true })
    const [pay] = await owner.select().from(payment).where(eq(payment.orderId, orderId))
    expect(pay).toMatchObject({ status: 'captured', providerRef: 'ref_1' })
  })

  it('fills in a placeholder reference from the event found by its key', async () => {
    const { storeId, orderId } = await seedOrder()
    await owner
      .update(payment)
      .set({ idempotencyKey: `${orderId}:1`, providerRef: `attempt_${orderId}:1` })
      .where(eq(payment.orderId, orderId))
    const p = scripted({
      captured: { eventId: 'evt_p', providerRef: 'gw_ref', idempotencyKey: `${orderId}:1` },
    })
    await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
    )
    const [pay] = await owner.select().from(payment).where(eq(payment.orderId, orderId))
    expect(pay).toMatchObject({ status: 'captured', providerRef: 'gw_ref' })
  })

  it('rejects a bad signature and stores nothing', async () => {
    const { storeId } = await seedOrder()
    const p = scripted({ captured: { eventId: 'evt_1', providerRef: 'ref_1' } })
    const r = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'bad' } }),
    )
    expect(r.ok).toBe(false)
    expect(await owner.select().from(paymentEvent)).toEqual([])
  })

  it('applies a capture once and treats a retry as a duplicate', async () => {
    const { storeId, orderId } = await seedOrder()
    const p = scripted({ captured: { eventId: 'evt_1', providerRef: 'ref_1' } })
    const first = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
    )
    expect(first).toMatchObject({
      ok: true,
      applied: true,
      duplicate: false,
      capturedOrderId: orderId,
    })
    const again = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
    )
    expect(again).toMatchObject({
      ok: true,
      applied: false,
      duplicate: true,
      capturedOrderId: null,
    })

    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.paymentStatus).toBe('paid')
    const [pay] = await owner.select().from(payment).where(eq(payment.providerRef, 'ref_1'))
    expect(pay).toMatchObject({ status: 'captured', providerPaymentId: 'pay_1' })
    const events = await owner.select().from(paymentEvent)
    expect(events).toHaveLength(1)
    expect(events[0]?.status).toBe('processed')

    // applyPaymentStatus wrote order.paid once, in the same transaction as the
    // capture; the duplicate delivery above did not run it again.
    const outbox = await owner.select().from(outboxEvent).where(eq(outboxEvent.storeId, storeId))
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ type: 'order.paid', payload: { orderId } })
  })

  it('keeps an order unpaid when the gateway reports less than the attempt', async () => {
    const { storeId, orderId } = await seedOrder()
    const p = scripted({ short: { eventId: 'evt_s', providerRef: 'ref_1', amountPaise: 1 } })
    const r = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'short', headers: { sig: 'good' } }),
    )
    expect(r).toMatchObject({ ok: true, applied: false, capturedOrderId: null })
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.paymentStatus).not.toBe('paid')
    const [ev] = await owner.select().from(paymentEvent)
    expect(ev?.error).toMatch(/amount mismatch/)
  })

  it('acknowledges an event for an unknown reference without applying anything', async () => {
    const { storeId } = await seedOrder()
    const p = scripted({ captured: { eventId: 'evt_9', providerRef: 'ref_unknown' } })
    const r = await withStore(app, storeId, (tx) =>
      handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
    )
    expect(r).toMatchObject({ ok: true, applied: false, duplicate: false })
  })

  it('keeps the failed mark when processing throws, and the retry still processes it', async () => {
    const { storeId, orderId } = await seedOrder()
    let breaks = 2
    const base = scripted({ captured: { eventId: 'evt_1', providerRef: 'ref_1' } })
    const p: PaymentProvider = {
      ...base,
      parseWebhook(i) {
        const r = base.parseWebhook(i)
        if (!r.ok || breaks === 0) return r
        breaks -= 1
        // A JS error, then a database error (the transaction is aborted).
        const charges = breaks === 1 ? null : { feePaise: 1e12, feeTaxPaise: 0, method: null }
        return {
          ...r,
          event: { type: 'payment.charges', providerRef: 'ref_1', charges, raw: {} } as never,
        }
      },
    }
    const send = () =>
      withStore(app, storeId, (tx) =>
        handlePaymentWebhook({ storeId, tx }, p, { rawBody: 'captured', headers: { sig: 'good' } }),
      )
    for (const _ of [1, 2]) {
      const r = await send()
      expect(r).toMatchObject({ ok: false, retry: true })
      const [ev] = await owner.select().from(paymentEvent)
      expect(ev).toMatchObject({ status: 'failed', eventId: 'evt_1' })
      expect(ev?.error).toBeTruthy()
    }
    // The gateway's retry is processed in full.
    expect(await send()).toMatchObject({ ok: true, applied: true, duplicate: false })
    const [ev] = await owner.select().from(paymentEvent)
    expect(ev?.status).toBe('processed')
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.paymentStatus).toBe('paid')
  })
})
