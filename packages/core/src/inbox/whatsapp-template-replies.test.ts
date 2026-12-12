/** SOURCE OF TRUTH: Inbox WhatsApp templates against the database — WHAT: once the 24-hour window has closed an approved template is still stored `sending` with one outbox row while free text is refused; a template outside WhatsApp or with an empty value is refused; the send job posts the template (not text) and saves the wamid; a customer's reply opens the window again / WHY: Meta only allows templates outside the window, and the server must enforce it whatever the browser sends */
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
import { staffSend } from './conversations-send'
import { inboxWhatsappDbIo, sendInboxWhatsappReply, type WhatsappTextResult } from './whatsapp-send'
import type { InboxTemplate } from './whatsapp-template-fill'
import {
  WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP,
  WHATSAPP_WINDOW_CLOSED,
  whatsappReplyOpen,
} from './whatsapp-window'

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

async function thread(storeId: string, channel: 'whatsapp' | 'web', sessionExpiresAt: Date | null) {
  const [c] = await owner
    .insert(inboxConversation)
    .values({
      storeId,
      channel,
      externalThreadId: channel === 'whatsapp' ? '919876543210' : null,
      sessionExpiresAt,
    })
    .returning()
  return c?.id as string
}

const dayAgo = () => new Date(Date.now() - 1000)
const followUp: InboxTemplate = {
  name: 'follow_up',
  language: 'en',
  variables: ['Asha', '#1042'],
}

describe('templates once the 24-hour window has closed', () => {
  it('stores an approved template as sending with one outbox row; free text is refused', async () => {
    const s = await newStore('s')
    const id = await thread(s, 'whatsapp', dayAgo())
    await expect(
      inStore(s, (ctx) => staffSend(ctx, { conversationId: id, body: 'Hi' }, 'u1')),
    ).rejects.toThrow(WHATSAPP_WINDOW_CLOSED)
    const { message } = await inStore(s, (ctx) =>
      staffSend(
        ctx,
        {
          conversationId: id,
          kind: 'template',
          body: 'Hi Asha, about order #1042',
          template: followUp,
        },
        'u1',
      ),
    )
    expect(message).toMatchObject({
      kind: 'template',
      deliveryStatus: 'sending',
      body: 'Hi Asha, about order #1042',
      payload: { template: followUp },
    })
    const rows = await owner.select().from(outboxEvent)
    expect(rows).toHaveLength(1)
  })

  it('also works with no customer message ever (a first message)', async () => {
    const s = await newStore('s')
    const id = await thread(s, 'whatsapp', null)
    const { message } = await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, kind: 'template', template: followUp }, 'u1'),
    )
    expect(message.body).toBe('follow_up')
  })

  it('refuses a template with an empty value, without a template, or outside WhatsApp', async () => {
    const s = await newStore('s')
    const wa = await thread(s, 'whatsapp', null)
    const web = await thread(s, 'web', null)
    await expect(
      inStore(s, (ctx) =>
        staffSend(
          ctx,
          { conversationId: wa, kind: 'template', template: { ...followUp, variables: ['', 'x'] } },
          'u1',
        ),
      ),
    ).rejects.toThrow('Fill in every template value')
    await expect(
      inStore(s, (ctx) => staffSend(ctx, { conversationId: wa, kind: 'template' }, 'u1')),
    ).rejects.toThrow('Pick an approved template')
    await expect(
      inStore(s, (ctx) =>
        staffSend(ctx, { conversationId: web, kind: 'template', template: followUp }, 'u1'),
      ),
    ).rejects.toThrow(WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP)
    expect(await owner.select().from(inboxMessage)).toEqual([])
  })

  it('the send job posts the template, not text, and saves the wamid', async () => {
    const s = await newStore('s')
    const id = await thread(s, 'whatsapp', dayAgo())
    const { message } = await inStore(s, (ctx) =>
      staffSend(
        ctx,
        { conversationId: id, kind: 'template', body: 'Hi Asha', template: followUp },
        'u1',
      ),
    )
    const texts: unknown[] = []
    const templates: unknown[] = []
    const ok: WhatsappTextResult = { ok: true, providerRef: 'wamid.T' }
    const io = inboxWhatsappDbIo(app, async () => [
      {
        id: 'whatsapp',
        label: 'WhatsApp',
        requires: 'phone',
        medium: 'whatsapp',
        send: async () => ({ ok: true, providerRef: 'x' }),
        sendText: async (input: unknown) => {
          texts.push(input)
          return ok
        },
        sendTemplate: async (input: unknown) => {
          templates.push(input)
          return ok
        },
      } as never,
    ])
    const job = { storeId: s, messageId: message.id }
    const r = await sendInboxWhatsappReply(io, job, { attemptsMade: 0, attempts: 4 })
    expect(r.done).toBe('sent')
    expect(texts).toEqual([])
    expect(templates).toEqual([{ to: '919876543210', template: followUp }])
    const [row] = await owner.select().from(inboxMessage).where(eq(inboxMessage.id, message.id))
    expect(row).toMatchObject({ externalId: 'wamid.T', deliveryStatus: 'sent' })
  })

  it('a channel without template sending fails the message for good', async () => {
    const s = await newStore('s')
    const id = await thread(s, 'whatsapp', null)
    const { message } = await inStore(s, (ctx) =>
      staffSend(ctx, { conversationId: id, kind: 'template', template: followUp }, 'u1'),
    )
    const io = inboxWhatsappDbIo(app, async () => [
      {
        id: 'whatsapp',
        label: 'WhatsApp',
        requires: 'phone',
        medium: 'whatsapp',
        send: async () => ({ ok: true, providerRef: 'x' }),
        sendText: async () => ({ ok: true, providerRef: 'never' }),
      } as never,
    ])
    const r = await sendInboxWhatsappReply(
      io,
      { storeId: s, messageId: message.id },
      { attemptsMade: 0, attempts: 4 },
    )
    expect(r.done).toBe('failed')
  })

  it('the window rule: closed after 24 hours, open again once the customer writes', () => {
    const now = new Date('2026-12-12T10:00:00Z')
    expect(
      whatsappReplyOpen(
        { channel: 'whatsapp', sessionExpiresAt: new Date('2026-12-12T09:00:00Z') },
        now,
      ),
    ).toBe(false)
    expect(
      whatsappReplyOpen(
        { channel: 'whatsapp', sessionExpiresAt: new Date('2026-12-13T09:59:00Z') },
        now,
      ),
    ).toBe(true)
  })
})
