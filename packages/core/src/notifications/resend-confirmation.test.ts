/** SOURCE OF TRUTH: resend confirmation tests — WHAT: "Resend order confirmation" and when it is refused / WHY: orders placed while email was unset got no message */
import {
  createDb,
  notification,
  order,
  orderNote,
  outboxEvent,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { Message, NotificationChannel } from '@commerce/notifications'
import { loadPlugins } from '@commerce/plugins'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { relayStoreOutbox } from '../outbox/relay'
import { corePlugin } from '../plugins/core-plugin'
import { deliverNotification } from './deliver'
import { type NotificationJob, notificationJobId } from './enqueue'
import {
  ConfirmationNotResendable,
  ConfirmationResentTooSoon,
  resendOrderConfirmation,
} from './resend-confirmation'
import { builtInNotificationRegistry } from './settings'

/** "Resend order confirmation" (12 Dec 2026): #2572–#2581 got no message while SES was unset. */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const registry = builtInNotificationRegistry()
const plugins = loadPlugins([corePlugin])
const STAFF = { author: 'asha@example.com', staffName: 'Asha', whatsapp: false }

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seedOrder(values: Partial<typeof order.$inferInsert> = {}) {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s?.id as string,
      number: 2572,
      status: 'open',
      subtotalPaise: 199900,
      totalPaise: 199900,
      paymentMethod: 'cod',
      email: 'buyer@example.com',
      phone: '919876543210',
      ...values,
    })
    .returning()
  return { storeId: s?.id as string, orderId: o?.id as string }
}

const resend = (
  storeId: string,
  orderId: string,
  opts: Partial<Parameters<typeof resendOrderConfirmation>[2]> = {},
) =>
  withStore(app, storeId, (tx) =>
    resendOrderConfirmation({ storeId, tx }, orderId, { ...STAFF, ...opts }),
  )

const outboxTypes = async () =>
  (await owner.select().from(outboxEvent).orderBy(asc(outboxEvent.createdAt))).map((r) => r.type)

function recorder(id: string, requires: 'email' | 'phone') {
  const channel: NotificationChannel & { sent: Message[] } = {
    id,
    label: id,
    requires,
    sent: [],
    async send(m) {
      channel.sent.push(m)
      return { ok: true, providerRef: `${id}_${channel.sent.length}` }
    },
  }
  return channel
}

describe('resendOrderConfirmation', () => {
  it('queues order_placed and records "Order confirmation resent by <staff>" on the timeline', async () => {
    const { storeId, orderId } = await seedOrder()
    const r = await resend(storeId, orderId)
    expect(r.templates).toEqual(['order_placed'])
    expect(await outboxTypes()).toEqual(['order.placed_resent'])
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(notes.map((n) => [n.body, n.author])).toEqual([
      ['Order confirmation resent by Asha', 'asha@example.com'],
    ])
  })

  it('also queues payment_received for an order paid after it was placed', async () => {
    const { storeId, orderId } = await seedOrder({ checkoutPaidAt: new Date() })
    const r = await resend(storeId, orderId)
    expect(r.templates).toEqual(['order_placed', 'payment_received'])
    expect((await outboxTypes()).sort()).toEqual(['order.paid_resent', 'order.placed_resent'])
  })

  it('refuses cancelled orders, drafts, imports and orders it cannot reach', async () => {
    const cases: Array<[Partial<typeof order.$inferInsert>, boolean, RegExp]> = [
      [{ status: 'cancelled' }, false, /cancelled/],
      [{ status: 'draft' }, false, /draft/],
      [{ importedFrom: 'shopify' }, false, /Imported/],
      [{ email: null }, false, /no email address/],
      [{ email: null, phone: null }, true, /no email address or phone/],
    ]
    for (const [values, whatsapp, message] of cases) {
      await resetDb(owner)
      const { storeId, orderId } = await seedOrder(values)
      const run = resend(storeId, orderId, { whatsapp })
      await expect(run).rejects.toBeInstanceOf(ConfirmationNotResendable)
      await expect(resend(storeId, orderId, { whatsapp })).rejects.toThrow(message)
      expect(await outboxTypes()).toEqual([])
    }
  })

  it('takes a phone alone while the store has WhatsApp', async () => {
    const { storeId, orderId } = await seedOrder({ email: null })
    await expect(resend(storeId, orderId, { whatsapp: true })).resolves.toEqual({
      templates: ['order_placed'],
    })
  })

  it('refuses a second resend within 5 minutes, then allows it', async () => {
    const { storeId, orderId } = await seedOrder()
    const first = new Date('2026-12-12T10:00:00Z')
    await resend(storeId, orderId, { now: first })
    const soon = resend(storeId, orderId, { now: new Date('2026-12-12T10:04:00Z') })
    await expect(soon).rejects.toBeInstanceOf(ConfirmationResentTooSoon)
    expect(await outboxTypes()).toEqual(['order.placed_resent'])
    await resend(storeId, orderId, { now: new Date('2026-12-12T10:05:30Z') })
    expect(await outboxTypes()).toEqual(['order.placed_resent', 'order.placed_resent'])
  })

  it('sends once when several clicks arrive together (order row lock)', async () => {
    const { storeId, orderId } = await seedOrder()
    const results = await Promise.allSettled([
      resend(storeId, orderId),
      resend(storeId, orderId),
      resend(storeId, orderId),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const refused = results.filter((r) => r.status === 'rejected')
    for (const r of refused) expect(r.reason).toBeInstanceOf(ConfirmationResentTooSoon)
    expect(await outboxTypes()).toEqual(['order.placed_resent'])
  })
})

describe('resend past the one-per-template rule', () => {
  it('relays each resend as its own keyed job marked resend, never the placement job id', async () => {
    const { storeId, orderId } = await seedOrder({ checkoutPaidAt: new Date() })
    await resend(storeId, orderId)
    const jobs: { data: NotificationJob; jobId: string | undefined }[] = []
    const notifications = {
      add: async (_: string, data: NotificationJob, opts?: { jobId?: string }) => {
        jobs.push({ data, jobId: opts?.jobId })
      },
    }
    await relayStoreOutbox({ db: app, plugins, notifications }, storeId)
    expect(jobs.map((j) => j.data.template).sort()).toEqual(['order_placed', 'payment_received'])
    for (const j of jobs) {
      expect(j.data.resend).toBe(true)
      expect(j.data.key).toBeTruthy()
      // The placement's own job id would make BullMQ drop the resend as a duplicate.
      expect(j.jobId).not.toBe(notificationJobId({ storeId, orderId, template: j.data.template }))
    }
  })

  it('delivers order_placed again over an existing sent row only when resending', async () => {
    const { storeId, orderId } = await seedOrder()
    await owner.insert(notification).values({
      storeId,
      orderId,
      channel: 'ses',
      template: 'order_placed',
      to: 'buyer@example.com',
      status: 'sent',
    })
    const email = recorder('ses', 'email')
    const deliver = (resendFlag: boolean) =>
      withStore(app, storeId, (tx) =>
        deliverNotification(
          { storeId, tx },
          { orderId, template: 'order_placed' },
          {
            registry,
            settingsSecret: 'test-settings-secret',
            channels: [email],
            resend: resendFlag,
          },
        ),
      )
    expect(await deliver(false)).toEqual([])
    expect(email.sent).toHaveLength(0)
    const results = await deliver(true)
    expect(results).toEqual([{ channel: 'ses', to: 'buyer@example.com', ok: true }])
    expect(email.sent).toHaveLength(1)
    const rows = await owner.select().from(notification).where(eq(notification.orderId, orderId))
    expect(rows.map((r) => [r.template, r.status, r.providerRef])).toEqual([
      ['order_placed', 'sent', 'ses_1'],
    ])
  })
})
