/** SOURCE OF TRUTH: Inbox WhatsApp replies against the database — WHAT: staffSend on a WhatsApp thread (stored `sending` with one `inbox.whatsapp_reply` outbox row; refused outside the 24-hour window and for cards; notes stay inside), the job's database seam saving the wamid or the failure once, and Meta's delivered report moving a sent reply on / WHY: the request must never call Meta, and a reply must reach the customer exactly once */
import {
  createDb,
  inboxConversation,
  inboxMessage,
  outboxEvent,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { applyWhatsappInboxReports } from '../platform-apps/whatsapp-inbound'
import { staffSend } from './conversations-send'
import { inboxWhatsappDbIo, sendInboxWhatsappReply, type WhatsappTextResult } from './whatsapp-send'
import { WHATSAPP_WINDOW_CLOSED } from './whatsapp-window'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function newStore(slug: string) {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  return s?.id as string
}

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

async function waThread(storeId: string, sessionExpiresAt: Date | null) {
  const [c] = await owner
    .insert(inboxConversation)
    .values({ storeId, channel: 'whatsapp', externalThreadId: '919876543210', sessionExpiresAt })
    .returning()
  return c?.id as string
}

const hourAhead = () => new Date(Date.now() + 60 * 60_000)
const first = { attemptsMade: 0, attempts: 4 }

/** The database seam with a fake WhatsApp channel. */
function io(result: WhatsappTextResult, sent: { to: string; body: string }[] = []) {
  return inboxWhatsappDbIo(app, async () => [
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      requires: 'phone',
      medium: 'whatsapp',
      send: async () => ({ ok: true, providerRef: 'x' }),
      sendText: async (input: { to: string; body: string }) => {
        sent.push(input)
        return result
      },
    } as never,
  ])
}

describe('staff replies on a WhatsApp thread', () => {
  it('stores the reply as sending with one outbox row, inside the window', async () => {
    const s = await newStore('s')
    const id = await waThread(s, hourAhead())
    const { message } = await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, body: 'Ships today', clientId: 'client-wa-1' }, 'u1'),
    )
    await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, body: 'Ships today', clientId: 'client-wa-1' }, 'u1'),
    )
    expect(message.deliveryStatus).toBe('sending')
    const rows = await owner
      .select({ payload: outboxEvent.payload })
      .from(outboxEvent)
      .where(eq(outboxEvent.type, 'inbox.whatsapp_reply'))
    expect(rows).toEqual([{ payload: { conversationId: id, messageId: message.id } }])
  })

  it('refuses outside the window and without a customer message; stores nothing', async () => {
    const s = await newStore('s')
    for (const at of [new Date(Date.now() - 1000), null]) {
      const id = await waThread(s, at)
      await expect(
        inStore(s, (ctx) => staffSend(ctx, { conversationId: id, body: 'Hi' }, 'u1')),
      ).rejects.toThrow(WHATSAPP_WINDOW_CLOSED)
    }
    expect(await owner.select().from(inboxMessage)).toEqual([])
    expect(await owner.select().from(outboxEvent)).toEqual([])
  })

  it('a note is kept inside, open window or not', async () => {
    const s = await newStore('s')
    const id = await waThread(s, null)
    const { message } = await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, kind: 'note', body: 'Call back' }, 'u1'),
    )
    expect(message.deliveryStatus).toBeNull()
    expect(await owner.select().from(outboxEvent)).toEqual([])
  })
})

describe('the send job against the database', () => {
  async function pending() {
    const s = await newStore('s')
    const id = await waThread(s, hourAhead())
    const { message } = await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, body: 'Ships today' }, 'u1'),
    )
    return { storeId: s, messageId: message.id }
  }

  it('sends once, saves the wamid as sent, and a delivered report moves it on', async () => {
    const job = await pending()
    const sent: { to: string; body: string }[] = []
    const r = await sendInboxWhatsappReply(
      io({ ok: true, providerRef: 'wamid.1' }, sent),
      job,
      first,
    )
    expect(r.done).toBe('sent')
    expect(sent).toEqual([{ to: '919876543210', body: 'Ships today' }])
    const again = await sendInboxWhatsappReply(io({ ok: true, providerRef: 'wamid.2' }), job, first)
    expect(again).toEqual({ done: 'skipped', why: 'already_sent' })
    const [row] = await owner.select().from(inboxMessage).where(eq(inboxMessage.id, job.messageId))
    expect(row).toMatchObject({ externalId: 'wamid.1', deliveryStatus: 'sent' })

    await inStore(job.storeId, (ctx) =>
      applyWhatsappInboxReports(ctx.tx, job.storeId, [
        {
          field: 'messages',
          value: { statuses: [{ id: 'wamid.1', status: 'delivered', timestamp: '1765440000' }] },
        },
      ]),
    )
    const [after] = await owner
      .select({ deliveryStatus: inboxMessage.deliveryStatus })
      .from(inboxMessage)
      .where(eq(inboxMessage.id, job.messageId))
    expect(after?.deliveryStatus).toBe('delivered')
  })

  it("saves a final failure with Meta's code beside the message's payload", async () => {
    const job = await pending()
    const r = await sendInboxWhatsappReply(
      io({ ok: false, error: 'Undeliverable', code: 131026, status: 400, retryable: false }),
      job,
      first,
    )
    expect(r.done).toBe('failed')
    const [row] = await owner.select().from(inboxMessage).where(eq(inboxMessage.id, job.messageId))
    expect(row?.deliveryStatus).toBe('failed')
    expect(row?.externalId).toBeNull()
    expect(row?.payload).toEqual({ whatsappError: { code: 131026, message: 'Undeliverable' } })
  })
})
