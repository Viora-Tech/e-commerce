/** SOURCE OF TRUTH: WhatsApp messages from customers into Inbox — WHAT: the `messages` part of a verified WhatsApp webhook: each customer message (`value.messages[]`) saved as a shopper message in the Inbox thread for their wa_id (once, keyed `wa:<wamid>` like echoes and history), the thread opened, unread and its 24-hour reply window moved; and Meta's delivered / read reports saved on our own messages in those threads / WHY: a merchant must see customers' WhatsApp messages in Inbox next to the replies they typed in the WhatsApp Business app */
/**
 * Payload (Meta's Cloud API webhook reference, 11 Dec 2026), under `entry[].changes[].value`
 * with `field: messages`:
 *
 * - `metadata.phone_number_id`: the business number the message came to.
 * - `contacts[]`: `{ wa_id, profile: { name } }`, the customer's WhatsApp name.
 * - `messages[]`: `from` (the customer's wa_id), `id` (`wamid…`), `timestamp`, `type` and the
 *   content under its type: `text.body`; `image|video|audio|document|sticker` with `id`,
 *   `mime_type`, `caption`, `filename`; `location` with `latitude`, `longitude`, `name`,
 *   `address`; `contacts[]`; `interactive.button_reply|list_reply` and `button` (a template's
 *   quick reply) with the title tapped; `reaction` (`message_id`, `emoji`); `unsupported` with
 *   `errors[{ code: 131060 }]`. `context.id` is the message it replies to.
 *
 * Media is not downloaded (Inbox has no store for WhatsApp media yet): the message keeps Meta's
 * media id and type so a later download can find it. Reactions are skipped, an Inbox message has
 * nowhere to hold one. The AI agent is not woken: WhatsApp AI replies are not switched on (staff
 * replies go out through `inbox/whatsapp-send.ts`).
 */
import { inboxConversation, inboxMessage, platformAccount, type StoreTx } from '@commerce/db'
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { MESSAGE_MAX } from '../inbox/constants'
import { encryptContactPhone } from '../inbox/identity'
import { appendMessage, type InboxConversationRow, type InboxMessageRow } from '../inbox/messages'
import { WHATSAPP_REPLY_WINDOW_MS } from '../inbox/whatsapp-window'
import { whatsappMessageText } from './whatsapp-app-messages'
import { whatsappStatusReports } from './whatsapp-reports'

type Change = { field?: string; value?: Record<string, unknown> }
type Obj = Record<string, unknown>

export { WHATSAPP_REPLY_WINDOW_MS }

export type IncomingWhatsappMessage = {
  /** The customer's WhatsApp id (digits): the thread. */
  threadId: string
  /** The WhatsApp message id (`wamid…`). */
  id: string
  at: Date
  body: string
  waType: string
  /** The business number it came to (`metadata.phone_number_id`); null when Meta left it out. */
  phoneNumberId: string | null
  contactName: string | null
  /** What the message carries besides its words (media id, place, contact card, reply). */
  detail: Record<string, unknown>
}

const list = (v: unknown): Obj[] =>
  Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : []
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const digits = (v: unknown) => str(v).replace(/\D/g, '').slice(0, 20)
const short = (v: unknown, n = 200) => str(v).slice(0, n)

function timeOf(v: unknown, now: Date): Date {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : now
}

const MEDIA_LABELS: Record<string, string> = {
  image: '[Photo]',
  video: '[Video]',
  audio: '[Voice message]',
  document: '[Document]',
  sticker: '[Sticker]',
}

/** Drops empty values so the stored payload stays small. */
function compact(o: Obj): Obj {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined))
}

/** The words Inbox shows for one customer message, and what else it carries. */
export function incomingWhatsappContent(m: Obj): { body: string; detail: Record<string, unknown> } {
  const type = str(m.type)
  const part = obj(m[type])
  const replyTo = short(obj(m.context).id)
  const base: Obj = replyTo ? { replyTo } : {}
  const label = MEDIA_LABELS[type]
  if (label) {
    const caption = str(part.caption).trim()
    const filename = short(part.filename)
    const words = caption || (type === 'document' ? filename : '')
    return {
      body: (words ? `${label} ${words}` : label).slice(0, MESSAGE_MAX),
      detail: {
        ...base,
        media: compact({
          id: short(part.id),
          mimeType: short(part.mime_type),
          filename,
          sha256: short(part.sha256),
          voice: part.voice === true ? true : undefined,
        }),
      },
    }
  }
  if (type === 'location') {
    const place = [str(part.name), str(part.address)].filter(Boolean).join(', ')
    const where = place || [str(part.latitude), str(part.longitude)].filter(Boolean).join(', ')
    return {
      body: (where ? `[Location] ${where}` : '[Location]').slice(0, MESSAGE_MAX),
      detail: {
        ...base,
        location: compact({
          latitude: Number(part.latitude),
          longitude: Number(part.longitude),
          name: short(part.name),
          address: short(part.address, 500),
          url: short(part.url, 500),
        }),
      },
    }
  }
  if (type === 'contacts') {
    const cards = list(m.contacts).map((c) => ({
      name: short(obj(c.name).formatted_name) || short(obj(c.name).first_name),
      phones: list(c.phones)
        .map((p) => short(p.phone, 40))
        .filter(Boolean),
    }))
    const words = cards.map((c) => [c.name, ...c.phones].filter(Boolean).join(' ')).join('; ')
    return {
      body: (words ? `[Contact] ${words}` : '[Contact]').slice(0, MESSAGE_MAX),
      detail: { ...base, contacts: cards.slice(0, 10) },
    }
  }
  if (type === 'interactive') {
    const tapped = obj(part.button_reply ?? part.list_reply)
    return {
      body: (str(tapped.title) || '[Reply]').slice(0, MESSAGE_MAX),
      detail: {
        ...base,
        reply: compact({
          kind: short(part.type),
          id: short(tapped.id),
          title: short(tapped.title),
        }),
      },
    }
  }
  if (type === 'button') {
    return {
      body: (str(part.text) || '[Reply]').slice(0, MESSAGE_MAX),
      detail: { ...base, reply: compact({ kind: 'button', payload: short(part.payload) }) },
    }
  }
  return { body: whatsappMessageText(m), detail: base }
}

/**
 * The customer messages in one `messages` change, oldest first. Reactions are left out (an
 * Inbox message cannot hold one); everything else, an unsupported message included, becomes a
 * message with a label when it has no words.
 */
export function whatsappIncomingMessages(
  change: Change,
  now = new Date(),
): IncomingWhatsappMessage[] {
  if (change.field !== 'messages') return []
  const value = change.value ?? {}
  const phoneNumberId = short(obj(value.metadata).phone_number_id) || null
  const names = new Map<string, string>()
  for (const c of list(value.contacts)) {
    const name = short(obj(c.profile).name)
    if (name) names.set(digits(c.wa_id), name)
  }
  return list(value.messages)
    .flatMap((m): IncomingWhatsappMessage[] => {
      const threadId = digits(m.from)
      const id = short(m.id)
      const waType = str(m.type)
      if (!threadId || !id || waType === 'reaction') return []
      const { body, detail } = incomingWhatsappContent(m)
      return [
        {
          threadId,
          id,
          at: timeOf(m.timestamp, now),
          body,
          waType,
          phoneNumberId,
          contactName: names.get(threadId) ?? null,
          detail,
        },
      ]
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime())
}

export type SavedWhatsappMessage = {
  conversation: InboxConversationRow
  message: InboxMessageRow
}

type SaveOpts = { settingsSecret?: string | undefined }

/** The store's latest WhatsApp thread with this customer, opened again, or a new open one. */
async function liveThread(
  tx: StoreTx,
  storeId: string,
  first: IncomingWhatsappMessage,
  contactName: string | null,
  settingsSecret: string | undefined,
): Promise<InboxConversationRow> {
  const [found] = await tx
    .select()
    .from(inboxConversation)
    .where(
      and(
        eq(inboxConversation.storeId, storeId),
        eq(inboxConversation.channel, 'whatsapp'),
        eq(inboxConversation.externalThreadId, first.threadId),
      ),
    )
    .orderBy(desc(inboxConversation.id))
    .limit(1)
  const phone =
    settingsSecret && !found?.contactPhone
      ? encryptContactPhone(`+${first.threadId}`, settingsSecret)
      : null
  if (found) {
    const patch: Partial<typeof inboxConversation.$inferInsert> = {}
    // A customer writing again opens a closed thread, as on the storefront chat.
    if (found.status === 'closed')
      Object.assign(patch, { status: 'open', closedAt: null, closedBy: null })
    if (!found.contactName && contactName) patch.contactName = contactName
    if (phone) Object.assign(patch, { contactPhone: phone.cipher, contactPhoneIndex: phone.index })
    if (!Object.keys(patch).length) return found
    const [updated] = await tx
      .update(inboxConversation)
      .set(patch)
      .where(eq(inboxConversation.id, found.id))
      .returning()
    return updated ?? found
  }
  const [created] = await tx
    .insert(inboxConversation)
    .values({
      storeId,
      channel: 'whatsapp',
      status: 'open',
      externalThreadId: first.threadId,
      contactName,
      contactPhone: phone?.cipher ?? null,
      contactPhoneIndex: phone?.index ?? null,
      lastMessageAt: first.at,
      createdAt: first.at,
      updatedAt: first.at,
    })
    .returning()
  if (!created) throw new Error('WhatsApp thread could not be stored')
  return created
}

/** The business number this store connected, when it was saved. */
async function storePhoneNumberId(tx: StoreTx, storeId: string): Promise<string | null> {
  const [row] = await tx
    .select({ detail: platformAccount.detail })
    .from(platformAccount)
    .where(and(eq(platformAccount.storeId, storeId), eq(platformAccount.platform, 'whatsapp')))
  return row?.detail?.phoneNumberId || null
}

/**
 * Saves customer messages into their Inbox threads through the one Inbox writer
 * (`appendMessage`): preview, last message time, staff unread count and the staff push
 * (`inbox.message_received`) move as for a storefront chat message. A message already saved
 * (Meta retries, or the same message in a history chunk) changes nothing. A blocked thread
 * gets nothing, as a blocked storefront chat refuses. Messages to a number other than the
 * store's own are skipped. Answers the new messages, for the realtime events.
 */
export async function saveIncomingWhatsappMessages(
  tx: StoreTx,
  storeId: string,
  messages: IncomingWhatsappMessage[],
  opts: SaveOpts = {},
): Promise<SavedWhatsappMessage[]> {
  if (!messages.length) return []
  const ours = await storePhoneNumberId(tx, storeId)
  const byThread = new Map<string, IncomingWhatsappMessage[]>()
  for (const m of messages) {
    if (ours && m.phoneNumberId && m.phoneNumberId !== ours) continue
    byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m])
  }
  const saved: SavedWhatsappMessage[] = []
  for (const thread of byThread.values()) {
    thread.sort((a, b) => a.at.getTime() - b.at.getTime())
    const first = thread[0] as IncomingWhatsappMessage
    const name = thread.find((m) => m.contactName)?.contactName ?? null
    let conversation = await liveThread(tx, storeId, first, name, opts.settingsSecret)
    if (conversation.status === 'blocked') continue
    let newest: Date | null = null
    for (const m of thread) {
      const { message, created } = await appendMessage(
        tx,
        storeId,
        conversation,
        {
          sender: 'shopper',
          kind: 'text',
          body: m.body,
          payload: { source: 'whatsapp', via: 'live', waType: m.waType, ...m.detail },
          clientId: `wa:${m.id}`,
          externalId: m.id,
        },
        m.at,
      )
      if (!created) continue
      newest = m.at
      saved.push({ conversation, message })
    }
    if (!newest) continue
    const window = new Date(newest.getTime() + WHATSAPP_REPLY_WINDOW_MS)
    if (!conversation.sessionExpiresAt || conversation.sessionExpiresAt < window) {
      const [fresh] = await tx
        .update(inboxConversation)
        .set({ sessionExpiresAt: window })
        .where(eq(inboxConversation.id, conversation.id))
        .returning()
      if (fresh) conversation = fresh
    } else {
      const [fresh] = await tx
        .select()
        .from(inboxConversation)
        .where(eq(inboxConversation.id, conversation.id))
      if (fresh) conversation = fresh
    }
    // Every event of this thread carries its latest list row (unread count, status).
    for (const s of saved) if (s.conversation.id === conversation.id) s.conversation = conversation
  }
  return saved
}

/**
 * Later reports win, but a late "delivered" never downgrades a "read" (failed always lands).
 * `sending` and `sent` are ours (an Inbox reply queued, then accepted by Meta): any report
 * moves them on.
 */
const RANK: Record<string, number> = { sending: 0, sent: 0, delivered: 1, read: 2, failed: 3 }

/**
 * Meta's delivered / read / failed reports on messages the business sent into an Inbox
 * WhatsApp thread (`inbox_message.external_id`, staff or AI). Messages typed in the WhatsApp
 * Business app are saved with their WhatsApp id, so their reports land too. Answers how many
 * messages changed.
 */
export async function applyWhatsappInboxReports(
  tx: StoreTx,
  storeId: string,
  changes: Change[],
  now = new Date(),
): Promise<number> {
  let changed = 0
  for (const r of changes.flatMap((c) => whatsappStatusReports(c, now))) {
    const lower = Object.entries(RANK)
      .filter(([, rank]) => rank < (RANK[r.status] ?? 0))
      .map(([status]) => status)
    const rows = await tx
      .update(inboxMessage)
      .set(
        r.status === 'failed'
          ? {
              deliveryStatus: r.status,
              // The admin shows why on hover (`payload.whatsappError`, as a failed send saves it).
              payload: sql`coalesce(${inboxMessage.payload}, '{}'::jsonb) || ${JSON.stringify({
                whatsappError: { code: null, message: r.error ?? '' },
              })}::jsonb`,
            }
          : { deliveryStatus: r.status },
      )
      .where(
        and(
          eq(inboxMessage.storeId, storeId),
          eq(inboxMessage.externalId, r.id),
          inArray(inboxMessage.sender, ['staff', 'ai']),
          r.status === 'failed'
            ? undefined
            : or(isNull(inboxMessage.deliveryStatus), inArray(inboxMessage.deliveryStatus, lower)),
        ),
      )
      .returning({ id: inboxMessage.id })
    changed += rows.length
  }
  return changed
}
