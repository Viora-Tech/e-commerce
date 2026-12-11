/** SOURCE OF TRUTH: WhatsApp coexistence webhooks — WHAT: the `smb_message_echoes`, `history` and `smb_app_state_sync` parts of a verified WhatsApp webhook: messages the business typed in the WhatsApp Business app and its past chats saved into Inbox threads (once each, keyed on the WhatsApp message id), and contact names from the app / WHY: a number on both the app and our platform must show one conversation, whichever side a message was sent from */
/**
 * Payload shapes (Meta's coexistence guide, 11 Dec 2026), each under
 * `entry[].changes[].value`:
 *
 * - `smb_message_echoes`: `message_echoes[]` with `from` (the business), `to` (the customer),
 *   `id`, `timestamp`, `type` and the content under its type (`text.body`, `image.caption`…).
 * - `history`: `history[]`, each `{ metadata: { phase, chunk_order, progress }, threads[] }`
 *   with `threads[].id` (the customer's wa_id) and `threads[].messages[]`; or
 *   `{ errors: [{ code: 2593109 }] }` when the business chose not to share its history.
 * - `smb_app_state_sync`: `state_sync[]` with `type: contact`, `contact.phone_number`,
 *   `contact.full_name`, `action` (`add` / `remove`).
 *
 * Imported messages are never "unread" and never wake the AI agent: they already happened in
 * the app. A thread new to us is created open for a live echo and closed for history.
 */
import { inboxConversation, inboxMessage, type StoreTx } from '@commerce/db'
import { and, desc, eq, sql } from 'drizzle-orm'
import { MESSAGE_MAX } from '../inbox/constants'
import { encryptContactPhone } from '../inbox/identity'
import { previewOf } from '../inbox/rules'

type Change = { field?: string; value?: Record<string, unknown> }
type Obj = Record<string, unknown>

/** Meta's "the business declined to share its chat history" error. */
export const HISTORY_DECLINED_CODE = 2593109
/** Meta's "message type not supported" error (first messages from ads, companion devices). */
export const UNSUPPORTED_MESSAGE_CODE = 131060

export type ImportedWhatsappMessage = {
  /** The customer's WhatsApp id (digits): the thread. */
  threadId: string
  /** The WhatsApp message id (`wamid…`). */
  id: string
  at: Date
  sender: 'shopper' | 'staff'
  body: string
  waType: string
  via: 'echo' | 'history'
  contactName: string | null
}

const list = (v: unknown): Obj[] =>
  Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : []
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const digits = (v: unknown) => str(v).replace(/\D/g, '').slice(0, 20)

function timeOf(v: unknown, now: Date): Date {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : now
}

const LABELS: Record<string, string> = {
  image: '[Photo]',
  video: '[Video]',
  audio: '[Voice message]',
  voice: '[Voice message]',
  document: '[Document]',
  sticker: '[Sticker]',
  location: '[Location]',
  contacts: '[Contact]',
  reaction: '[Reaction]',
  media_placeholder: '[Media]',
  unsupported: '[Message not supported]',
}

/** The words a message shows in Inbox: its text, a caption, or a short label for the type. */
export function whatsappMessageText(m: Obj): string {
  const type = str(m.type)
  const part = (m[type] ?? {}) as Obj
  const text =
    str((m.text as Obj | undefined)?.body) ||
    str(part.body) ||
    str(part.caption) ||
    (type === 'reaction' && str(part.emoji) ? `${LABELS.reaction} ${str(part.emoji)}` : '') ||
    (type === 'button' ? str(part.text) : '') ||
    (type === 'interactive'
      ? str(((part.button_reply ?? part.list_reply) as Obj | undefined)?.title)
      : '')
  return (text || LABELS[type] || `[${type || 'Message'}]`).slice(0, MESSAGE_MAX)
}

function contactNames(value: Obj): Map<string, string> {
  const names = new Map<string, string>()
  for (const c of list(value.contacts)) {
    const name = str((c.profile as Obj | undefined)?.name).slice(0, 200)
    if (name) names.set(digits(c.wa_id), name)
  }
  return names
}

/** Messages the business sent from the WhatsApp Business app (`smb_message_echoes`). */
export function whatsappEchoMessages(change: Change, now = new Date()): ImportedWhatsappMessage[] {
  if (change.field !== 'smb_message_echoes') return []
  const value = change.value ?? {}
  const names = contactNames(value)
  return list(value.message_echoes).flatMap((m): ImportedWhatsappMessage[] => {
    const threadId = digits(m.to)
    const id = str(m.id).slice(0, 200)
    if (!threadId || !id) return []
    return [
      {
        threadId,
        id,
        at: timeOf(m.timestamp, now),
        sender: 'staff',
        body: whatsappMessageText(m),
        waType: str(m.type),
        via: 'echo',
        contactName: names.get(threadId) ?? null,
      },
    ]
  })
}

export type WhatsappHistoryChunk = {
  messages: ImportedWhatsappMessage[]
  /** The business chose not to share its history (2593109). */
  declined: boolean
  /** 0 (last day), 1 (1 to 90 days), 2 (90 to 180 days); null when Meta left it out. */
  phase: number | null
  progress: number | null
}

/** One `history` webhook: the past messages in it, or that sharing was declined. */
export function whatsappHistoryOf(change: Change, now = new Date()): WhatsappHistoryChunk | null {
  if (change.field !== 'history') return null
  const chunk: WhatsappHistoryChunk = { messages: [], declined: false, phase: null, progress: null }
  for (const h of list(change.value?.history)) {
    if (list(h.errors).some((e) => Number(e.code) === HISTORY_DECLINED_CODE)) chunk.declined = true
    const meta = (h.metadata ?? {}) as Obj
    const phase = Number(meta.phase)
    const progress = Number(meta.progress)
    if (str(meta.phase) !== '' && Number.isFinite(phase))
      chunk.phase = Math.max(chunk.phase ?? 0, phase)
    if (str(meta.progress) !== '' && Number.isFinite(progress))
      chunk.progress = Math.max(chunk.progress ?? 0, progress)
    for (const t of list(h.threads)) {
      const threadId = digits(t.id) || digits((t.context as Obj | undefined)?.wa_id)
      if (!threadId) continue
      for (const m of list(t.messages)) {
        const id = str(m.id).slice(0, 200)
        if (!id) continue
        chunk.messages.push({
          threadId,
          id,
          at: timeOf(m.timestamp, now),
          // The customer's own messages come from their number; everything else is the business.
          sender: digits(m.from) === threadId ? 'shopper' : 'staff',
          body: whatsappMessageText(m),
          waType: str(m.type),
          via: 'history',
          contactName: null,
        })
      }
    }
  }
  return chunk
}

export type WhatsappAppContact = { phone: string; name: string; action: 'add' | 'remove' }

/** Contacts from the WhatsApp Business app (`smb_app_state_sync`). */
export function whatsappContactsOf(change: Change): WhatsappAppContact[] {
  if (change.field !== 'smb_app_state_sync') return []
  return list(change.value?.state_sync).flatMap((s): WhatsappAppContact[] => {
    if (str(s.type) !== 'contact') return []
    const c = (s.contact ?? {}) as Obj
    const phone = digits(c.phone_number)
    if (!phone) return []
    return [
      {
        phone,
        name: (str(c.full_name) || str(c.first_name)).slice(0, 200),
        action: str(s.action) === 'remove' ? 'remove' : 'add',
      },
    ]
  })
}

/** How many 131060 "unsupported message" errors one `messages` change carries. */
export function unsupportedMessageCount(change: Change): number {
  if (change.field !== 'messages') return 0
  const value = change.value ?? {}
  const errorsIn = (o: Obj) =>
    list(o.errors).filter((e) => Number(e.code) === UNSUPPORTED_MESSAGE_CODE).length
  return (
    errorsIn(value) +
    list(value.messages).reduce((n, m) => n + errorsIn(m), 0) +
    list(value.statuses).reduce((n, s) => n + errorsIn(s), 0)
  )
}

/** The store's latest WhatsApp thread with this customer, or a new one. */
async function threadFor(
  tx: StoreTx,
  storeId: string,
  first: ImportedWhatsappMessage,
  settingsSecret: string | undefined,
) {
  const [found] = await tx
    .select({
      id: inboxConversation.id,
      lastMessageAt: inboxConversation.lastMessageAt,
      contactName: inboxConversation.contactName,
    })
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
  if (found) {
    if (!found.contactName && first.contactName)
      await tx
        .update(inboxConversation)
        .set({ contactName: first.contactName })
        .where(eq(inboxConversation.id, found.id))
    return found
  }
  const phone = settingsSecret ? encryptContactPhone(`+${first.threadId}`, settingsSecret) : null
  const live = first.via === 'echo'
  const [created] = await tx
    .insert(inboxConversation)
    .values({
      storeId,
      channel: 'whatsapp',
      status: live ? 'open' : 'closed',
      ...(live ? {} : { closedAt: first.at }),
      externalThreadId: first.threadId,
      contactName: first.contactName,
      contactPhone: phone?.cipher ?? null,
      contactPhoneIndex: phone?.index ?? null,
      lastMessageAt: first.at,
      createdAt: first.at,
    })
    .returning({
      id: inboxConversation.id,
      lastMessageAt: inboxConversation.lastMessageAt,
      contactName: inboxConversation.contactName,
    })
  if (!created) throw new Error('WhatsApp thread could not be stored')
  return created
}

/**
 * Saves the messages into their Inbox threads. A message already saved (same WhatsApp id in
 * that thread) is skipped, so Meta's retries and repeated history chunks change nothing. The
 * thread's preview moves only when a message is newer than what it shows. Answers how many
 * messages were new.
 */
export async function importWhatsappMessages(
  tx: StoreTx,
  storeId: string,
  messages: ImportedWhatsappMessage[],
  settingsSecret?: string,
): Promise<number> {
  const byThread = new Map<string, ImportedWhatsappMessage[]>()
  for (const m of messages) byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m])
  let saved = 0
  for (const thread of byThread.values()) {
    thread.sort((a, b) => a.at.getTime() - b.at.getTime())
    const first = {
      ...(thread[0] as ImportedWhatsappMessage),
      contactName: thread.find((m) => m.contactName)?.contactName ?? null,
      // A thread with a live echo in it is a conversation going on now.
      via: thread.some((m) => m.via === 'echo') ? ('echo' as const) : ('history' as const),
    }
    const conversation = await threadFor(tx, storeId, first, settingsSecret)
    let newest: ImportedWhatsappMessage | null = null
    for (const m of thread) {
      const [row] = await tx
        .insert(inboxMessage)
        .values({
          storeId,
          conversationId: conversation.id,
          sender: m.sender,
          kind: 'text',
          body: m.body,
          payload: { source: 'whatsapp_business_app', via: m.via, waType: m.waType },
          clientId: `wa:${m.id}`,
          externalId: m.id,
          createdAt: m.at,
        })
        .onConflictDoNothing({ target: [inboxMessage.conversationId, inboxMessage.clientId] })
        .returning({ id: inboxMessage.id })
      if (!row) continue
      saved++
      newest = m
    }
    if (!newest) continue
    await tx
      .update(inboxConversation)
      .set({
        lastMessageAt: newest.at,
        lastMessagePreview: previewOf(newest.body),
        lastSender: newest.sender,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(inboxConversation.id, conversation.id),
          sql`${inboxConversation.lastMessageAt} <= ${newest.at.toISOString()}::timestamptz`,
        ),
      )
  }
  return saved
}

/** Names from the app's contacts on the store's WhatsApp threads that have none yet. */
export async function applyWhatsappContacts(
  tx: StoreTx,
  storeId: string,
  contacts: WhatsappAppContact[],
): Promise<number> {
  let changed = 0
  for (const c of contacts) {
    if (c.action !== 'add' || !c.name) continue
    const rows = await tx
      .update(inboxConversation)
      .set({ contactName: c.name })
      .where(
        and(
          eq(inboxConversation.storeId, storeId),
          eq(inboxConversation.channel, 'whatsapp'),
          eq(inboxConversation.externalThreadId, c.phone),
          sql`${inboxConversation.contactName} is null`,
        ),
      )
      .returning({ id: inboxConversation.id })
    changed += rows.length
  }
  return changed
}
