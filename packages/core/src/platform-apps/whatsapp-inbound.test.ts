/** SOURCE OF TRUTH: WhatsApp customer messages into Inbox tests — WHAT: parsing every `messages` webhook type, saving into the customer's thread (new, closed, blocked, other number), Meta's retries changing nothing, the unread count, preview and 24-hour window, the inbox delivery reports, and that STOP and delivery reports still read the same webhook / WHY: Meta repeats webhooks for days, and the order-update handlers share the `messages` field */
import { inboxConversation, inboxMessage, platformAccount, type StoreTx } from '@commerce/db'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { whatsappEventUpdate } from './meta-callbacks'
import {
  applyWhatsappInboxReports,
  incomingWhatsappContent,
  saveIncomingWhatsappMessages,
  WHATSAPP_REPLY_WINDOW_MS,
  whatsappIncomingMessages,
} from './whatsapp-inbound'
import { whatsappOptOutsOf, whatsappStatusReports } from './whatsapp-reports'

/* ---------- the one Inbox writer, as a fake ---------- */

type Conv = Record<string, unknown> & { id: string; status: string }
type Msg = { conversationId: string; clientId: string; body: string; externalId: string | null }

const state = {
  conversations: [] as Conv[],
  messages: [] as Msg[],
  phoneNumberId: 'PN1' as string | null,
  updates: [] as Record<string, unknown>[],
}

vi.mock('../inbox/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbox/messages')>()),
  appendMessage: vi.fn(
    async (
      _tx: unknown,
      _storeId: string,
      conversation: { id: string },
      m: { body: string; clientId: string; externalId: string | null; payload: unknown },
      now: Date,
    ) => {
      const dup = state.messages.find(
        (x) => x.conversationId === conversation.id && x.clientId === m.clientId,
      )
      if (dup) return { message: dup, created: false }
      const row = { conversationId: conversation.id, ...m, createdAt: now }
      state.messages.push(row)
      const c = state.conversations.find((x) => x.id === conversation.id) as Conv
      Object.assign(c, {
        unreadStaff: Number(c.unreadStaff ?? 0) + 1,
        lastMessagePreview: m.body.slice(0, 140),
        lastMessageAt: now,
        lastSender: 'shopper',
      })
      return { message: row, created: true }
    },
  ),
}))

/** Just enough of a Drizzle transaction for the thread look-up and its updates. */
function fakeTx(): StoreTx {
  const read = (table: unknown) =>
    table === platformAccount
      ? state.phoneNumberId
        ? [{ detail: { phoneNumberId: state.phoneNumberId } }]
        : []
      : table === inboxConversation
        ? state.conversations.slice(-1)
        : []
  const query = () => {
    let table: unknown = null
    const q = {
      from: (t: unknown) => {
        table = t
        return q
      },
      where: () => q,
      orderBy: () => q,
      limit: () => q,
      // biome-ignore lint/suspicious/noThenProperty: a Drizzle query is awaited
      then: (ok: (v: unknown[]) => unknown) => Promise.resolve(read(table)).then(ok),
    }
    return q
  }
  return {
    select: () => query(),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          state.updates.push(patch)
          const rows =
            table === inboxConversation
              ? state.conversations.slice(-1).map((c) => Object.assign(c, patch))
              : table === inboxMessage
                ? [{ id: 'm' }]
                : []
          return { returning: async () => rows }
        },
      }),
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => {
          const row = { id: `c${state.conversations.length + 1}`, ...v } as Conv
          state.conversations.push(row)
          return [row]
        },
      }),
    }),
  } as unknown as StoreTx
}

/* ---------- webhook payloads ---------- */

const T = 1_765_400_000
const change = (messages: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  field: 'messages',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '919800000000', phone_number_id: 'PN1' },
    contacts: [{ wa_id: '919811111111', profile: { name: 'Asha' } }],
    messages,
    ...extra,
  },
})
const text = (id: string, body: string, at = T) => ({
  from: '919811111111',
  id,
  timestamp: String(at),
  type: 'text',
  text: { body },
})

beforeEach(() => {
  state.conversations = []
  state.messages = []
  state.phoneNumberId = 'PN1'
  state.updates = []
})

describe('whatsappIncomingMessages', () => {
  it('reads a text with the contact name, number and time', () => {
    const [m] = whatsappIncomingMessages(change([text('wamid.1', 'Is the mouse in stock?')]))
    expect(m).toMatchObject({
      threadId: '919811111111',
      id: 'wamid.1',
      body: 'Is the mouse in stock?',
      waType: 'text',
      phoneNumberId: 'PN1',
      contactName: 'Asha',
      at: new Date(T * 1000),
    })
  })

  it('ignores other fields, reactions and messages without a sender or id', () => {
    expect(whatsappIncomingMessages({ field: 'history', value: {} })).toEqual([])
    const msgs = whatsappIncomingMessages(
      change([
        {
          from: '919811111111',
          id: 'wamid.r',
          type: 'reaction',
          reaction: { message_id: 'wamid.1', emoji: '👍' },
        },
        { id: 'wamid.x', type: 'text', text: { body: 'no sender' } },
        { from: '919811111111', type: 'text', text: { body: 'no id' } },
      ]),
    )
    expect(msgs).toEqual([])
  })

  it('sorts a batch oldest first', () => {
    const msgs = whatsappIncomingMessages(change([text('b', 'two', T + 5), text('a', 'one', T)]))
    expect(msgs.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('statuses-only changes carry no customer messages', () => {
    expect(
      whatsappIncomingMessages({
        field: 'messages',
        value: { statuses: [{ id: 'wamid.s', status: 'read', timestamp: String(T) }] },
      }),
    ).toEqual([])
  })
})

describe('incomingWhatsappContent', () => {
  it('labels media and keeps its id, type and caption', () => {
    expect(
      incomingWhatsappContent({
        type: 'image',
        image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'This one', sha256: 'abc' },
      }),
    ).toEqual({
      body: '[Photo] This one',
      detail: { media: { id: 'MEDIA1', mimeType: 'image/jpeg', sha256: 'abc' } },
    })
    expect(incomingWhatsappContent({ type: 'audio', audio: { id: 'A', voice: true } })).toEqual({
      body: '[Voice message]',
      detail: { media: { id: 'A', voice: true } },
    })
    expect(
      incomingWhatsappContent({ type: 'document', document: { id: 'D', filename: 'bill.pdf' } })
        .body,
    ).toBe('[Document] bill.pdf')
    expect(incomingWhatsappContent({ type: 'sticker', sticker: { id: 'S' } }).body).toBe(
      '[Sticker]',
    )
    expect(incomingWhatsappContent({ type: 'video', video: { id: 'V' } }).body).toBe('[Video]')
  })

  it('reads a location, by name or by coordinates', () => {
    expect(
      incomingWhatsappContent({
        type: 'location',
        location: { latitude: 28.6, longitude: 77.2, name: 'Home', address: 'Delhi' },
      }),
    ).toEqual({
      body: '[Location] Home, Delhi',
      detail: { location: { latitude: 28.6, longitude: 77.2, name: 'Home', address: 'Delhi' } },
    })
    expect(
      incomingWhatsappContent({ type: 'location', location: { latitude: 1, longitude: 2 } }).body,
    ).toBe('[Location] 1, 2')
  })

  it('reads a shared contact card', () => {
    expect(
      incomingWhatsappContent({
        type: 'contacts',
        contacts: [{ name: { formatted_name: 'Ravi' }, phones: [{ phone: '+91 98' }] }],
      }),
    ).toEqual({
      body: '[Contact] Ravi +91 98',
      detail: { contacts: [{ name: 'Ravi', phones: ['+91 98'] }] },
    })
  })

  it('reads the title of a tapped button or list row, and a template quick reply', () => {
    expect(
      incomingWhatsappContent({
        type: 'interactive',
        interactive: { type: 'button_reply', button_reply: { id: 'yes', title: 'Confirm order' } },
        context: { id: 'wamid.ours' },
      }),
    ).toEqual({
      body: 'Confirm order',
      detail: {
        replyTo: 'wamid.ours',
        reply: { kind: 'button_reply', id: 'yes', title: 'Confirm order' },
      },
    })
    expect(
      incomingWhatsappContent({
        type: 'interactive',
        interactive: { type: 'list_reply', list_reply: { id: 'r', title: 'Blue' } },
      }).body,
    ).toBe('Blue')
    expect(
      incomingWhatsappContent({ type: 'button', button: { text: 'Track', payload: 'T' } }),
    ).toEqual({ body: 'Track', detail: { reply: { kind: 'button', payload: 'T' } } })
  })

  it('puts a placeholder on an unsupported message (131060) instead of failing', () => {
    expect(
      incomingWhatsappContent({
        type: 'unsupported',
        errors: [{ code: 131060, title: 'Message type unknown' }],
      }).body,
    ).toBe('[Message not supported]')
    expect(incomingWhatsappContent({ type: 'order' }).body).toBe('[order]')
  })
})

describe('saveIncomingWhatsappMessages', () => {
  const incoming = (...msgs: Record<string, unknown>[]) => whatsappIncomingMessages(change(msgs))

  it('starts an open thread, unread, with the preview and the 24-hour window', async () => {
    const saved = await saveIncomingWhatsappMessages(
      fakeTx(),
      'store',
      incoming(text('wamid.1', 'Hello'), text('wamid.2', 'Price?', T + 60)),
    )
    expect(saved).toHaveLength(2)
    const [c] = state.conversations
    expect(c).toMatchObject({
      channel: 'whatsapp',
      status: 'open',
      externalThreadId: '919811111111',
      contactName: 'Asha',
      unreadStaff: 2,
      lastMessagePreview: 'Price?',
      sessionExpiresAt: new Date((T + 60) * 1000 + WHATSAPP_REPLY_WINDOW_MS),
    })
    expect(state.messages.map((m) => [m.clientId, m.externalId])).toEqual([
      ['wa:wamid.1', 'wamid.1'],
      ['wa:wamid.2', 'wamid.2'],
    ])
    expect(saved[1]?.conversation).toBe(c)
  })

  it('changes nothing when Meta sends the same message again', async () => {
    await saveIncomingWhatsappMessages(fakeTx(), 'store', incoming(text('wamid.1', 'Hello')))
    const again = await saveIncomingWhatsappMessages(
      fakeTx(),
      'store',
      incoming(text('wamid.1', 'Hello')),
    )
    expect(again).toEqual([])
    expect(state.messages).toHaveLength(1)
    expect(state.conversations).toHaveLength(1)
    expect(state.conversations[0]?.unreadStaff).toBe(1)
  })

  it('opens a closed thread again and fills a missing name', async () => {
    state.conversations.push({
      id: 'old',
      status: 'closed',
      closedAt: new Date(),
      contactName: null,
    })
    await saveIncomingWhatsappMessages(fakeTx(), 'store', incoming(text('wamid.3', 'Back again')), {
      settingsSecret: 'x'.repeat(32),
    })
    expect(state.conversations).toHaveLength(1)
    expect(state.conversations[0]).toMatchObject({
      status: 'open',
      closedAt: null,
      contactName: 'Asha',
      unreadStaff: 1,
    })
    expect(state.conversations[0]?.contactPhone).toEqual(expect.any(String))
  })

  it('saves nothing into a blocked thread', async () => {
    state.conversations.push({ id: 'b', status: 'blocked', contactName: 'Spam' })
    expect(
      await saveIncomingWhatsappMessages(fakeTx(), 'store', incoming(text('w', 'hi'))),
    ).toEqual([])
    expect(state.messages).toEqual([])
  })

  it("skips messages to a number that is not the store's", async () => {
    state.phoneNumberId = 'OTHER'
    expect(
      await saveIncomingWhatsappMessages(fakeTx(), 'store', incoming(text('w', 'hi'))),
    ).toEqual([])
    expect(state.conversations).toEqual([])
  })
})

describe('applyWhatsappInboxReports', () => {
  it('saves delivered, read and failed reports, never sent', async () => {
    const n = await applyWhatsappInboxReports(fakeTx(), 'store', [
      {
        field: 'messages',
        value: {
          statuses: [
            { id: 'wamid.a', status: 'sent', timestamp: String(T) },
            { id: 'wamid.a', status: 'delivered', timestamp: String(T) },
            { id: 'wamid.a', status: 'read', timestamp: String(T) },
          ],
        },
      },
    ])
    expect(n).toBe(2)
    expect(state.updates).toEqual([{ deliveryStatus: 'delivered' }, { deliveryStatus: 'read' }])
  })
})

describe('the other readers of the same messages webhook', () => {
  const webhook = change([text('wamid.stop', 'STOP')], {
    statuses: [{ id: 'wamid.order', status: 'delivered', timestamp: String(T) }],
  })

  it('still finds STOP replies and delivery reports', () => {
    expect(whatsappOptOutsOf(webhook)).toEqual(['919811111111'])
    expect(whatsappStatusReports(webhook).map((r) => r.id)).toEqual(['wamid.order'])
    expect(whatsappIncomingMessages(webhook).map((m) => m.body)).toEqual(['STOP'])
  })

  it('records nothing on the account for a plain customer message', () => {
    expect(whatsappEventUpdate(change([text('w', 'hi')]))).toBeNull()
  })
})
