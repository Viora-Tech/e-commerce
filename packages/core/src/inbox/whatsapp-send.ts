/** SOURCE OF TRUTH: Inbox replies sent on WhatsApp — WHAT: the `{inbox}-whatsapp-send` job a staff reply in a WhatsApp thread queues (through the outbox), and its run: a free-form text (or, for a `template` message, the approved template with its values) from the store's number to the thread's wa_id, the returned wamid saved as `external_id` with `sent`, or `failed` with Meta's code and words on `payload.whatsappError`; only rate limits, 5xx and no answer are retried / WHY: Meta must never be called inside the request's transaction, and a reply typed in Inbox has to reach the customer's WhatsApp */
import type { Db, StoreTx } from '@commerce/db'
import { inboxConversation, inboxMessage, withStore } from '@commerce/db'
import type { NotificationChannel } from '@commerce/notifications'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { messageView } from './messages'
import { type InboxPublish, inboxChannels } from './realtime'
import { type InboxTemplate, InboxTemplateSchema } from './whatsapp-template-fill'
import { WHATSAPP_WINDOW_CLOSED, type WhatsappSendError } from './whatsapp-window'

/** Queue the worker sends Inbox WhatsApp replies from. Braces keep every key on one slot. */
export const INBOX_WHATSAPP_QUEUE = '{inbox}-whatsapp-send'

export type InboxWhatsappJob = { storeId: string; messageId: string }

export type InboxWhatsappQueue = {
  add(
    name: string,
    data: InboxWhatsappJob,
    opts?: {
      jobId?: string
      attempts?: number
      backoff?: { type: 'exponential' | 'fixed'; delay: number }
      removeOnComplete?: boolean | number
      removeOnFail?: boolean | number
    },
  ): Promise<unknown>
}

/** Tries per reply: the first send and up to three retries of a rate limit or a Meta outage. */
export const INBOX_WHATSAPP_ATTEMPTS = 4
const BACKOFF_MS = 5_000

/** Queues one reply; keyed by the message, so a re-dispatched outbox row never sends twice. */
export async function enqueueInboxWhatsappSend(
  queue: InboxWhatsappQueue,
  job: InboxWhatsappJob,
): Promise<void> {
  await queue.add('send', job, {
    jobId: `inbox-wa-${job.messageId}`,
    attempts: INBOX_WHATSAPP_ATTEMPTS,
    backoff: { type: 'exponential', delay: BACKOFF_MS },
    removeOnComplete: 1000,
    removeOnFail: 1000,
  })
}

/** What `WhatsappChannel.sendText` answers (`@commerce/notifications-whatsapp`). */
export type WhatsappTextResult =
  | { ok: true; providerRef: string }
  | { ok: false; error: string; code: number | null; status: number | null; retryable: boolean }

/**
 * The part of the WhatsApp channel a reply needs: free-form text, and an approved template
 * (`WhatsappChannel.sendTemplate`) for a message sent after the 24-hour window closed.
 */
export type WhatsappTextSender = {
  sendText(input: { to: string; body: string }): Promise<WhatsappTextResult>
  sendTemplate?(input: { to: string; template: InboxTemplate }): Promise<WhatsappTextResult>
}

/** The channel cannot send templates (an old or test channel). */
export const WHATSAPP_NO_TEMPLATES = 'This WhatsApp connection cannot send templates.'

const textSender = (c: NotificationChannel): c is NotificationChannel & WhatsappTextSender =>
  c.requires === 'phone' &&
  c.medium !== 'sms' &&
  typeof (c as Partial<WhatsappTextSender>).sendText === 'function'

/** The store's WhatsApp channel that can send free-form text, or null when none is on. */
export function whatsappTextChannel(channels: NotificationChannel[]): WhatsappTextSender | null {
  return channels.find(textSender) ?? null
}

/** Meta's code for a free-form message outside the 24-hour window ("re-engagement message"). */
export const WINDOW_CLOSED_CODE = 131047

export const WHATSAPP_NOT_CONNECTED = 'WhatsApp is not connected. Connect it in Apps → WhatsApp.'

export type WhatsappSendOutcome =
  | { kind: 'sent'; externalId: string }
  | { kind: 'retry'; error: string }
  | ({ kind: 'failed' } & WhatsappSendError)

/** BullMQ's count of earlier tries of this job, and how many it gets. */
export type SendAttempt = { attemptsMade: number; attempts: number }

/**
 * What one send's answer means for the message: saved as sent, tried again (a retryable error
 * with tries left), or failed for good with Meta's code and words.
 */
export function whatsappSendOutcome(
  result: WhatsappTextResult,
  attempt: SendAttempt,
): WhatsappSendOutcome {
  if (result.ok) return { kind: 'sent', externalId: result.providerRef }
  if (result.retryable && attempt.attemptsMade + 1 < attempt.attempts) {
    return { kind: 'retry', error: result.error }
  }
  const message = result.code === WINDOW_CLOSED_CODE ? WHATSAPP_WINDOW_CLOSED : result.error
  return { kind: 'failed', code: result.code, message: message.slice(0, 500) }
}

/** A reply still waiting to go out; `template` when it is an approved template, not free text. */
export type PendingWhatsappReply = {
  conversationId: string
  to: string
  body: string
  template?: InboxTemplate | undefined
}

/** Sends one reply: the template when the message carries one, else the text. Never throws. */
async function sendPending(
  channel: WhatsappTextSender,
  pending: PendingWhatsappReply,
): Promise<WhatsappTextResult> {
  if (!pending.template) return channel.sendText({ to: pending.to, body: pending.body })
  if (!channel.sendTemplate) {
    return { ok: false, error: WHATSAPP_NO_TEMPLATES, code: null, status: null, retryable: false }
  }
  return channel.sendTemplate({ to: pending.to, template: pending.template })
}

/** The database and the channel, behind a seam so the run is tested without either. */
export type InboxWhatsappIo = {
  /** The reply to send, or why there is nothing to send. */
  load(job: InboxWhatsappJob): Promise<PendingWhatsappReply | string>
  channel(storeId: string): Promise<WhatsappTextSender | null>
  /** Saves a final outcome; answers the realtime events for the staff inbox. */
  save(
    job: InboxWhatsappJob,
    outcome: Exclude<WhatsappSendOutcome, { kind: 'retry' }>,
  ): Promise<InboxPublish[]>
}

export type InboxWhatsappRunResult =
  | { done: 'skipped'; why: string }
  | { done: 'retry'; error: string }
  | { done: 'sent' | 'failed'; events: InboxPublish[] }

/**
 * One job: load the reply, send it, save what happened. A `retry` result means the worker
 * should throw so BullMQ tries again after its backoff; the last try never answers `retry`.
 */
export async function sendInboxWhatsappReply(
  io: InboxWhatsappIo,
  job: InboxWhatsappJob,
  attempt: SendAttempt,
): Promise<InboxWhatsappRunResult> {
  const pending = await io.load(job)
  if (typeof pending === 'string') return { done: 'skipped', why: pending }
  const channel = await io.channel(job.storeId)
  const outcome: WhatsappSendOutcome = channel
    ? whatsappSendOutcome(await sendPending(channel, pending), attempt)
    : { kind: 'failed', code: null, message: WHATSAPP_NOT_CONNECTED }
  if (outcome.kind === 'retry') return { done: 'retry', error: outcome.error }
  return { done: outcome.kind, events: await io.save(job, outcome) }
}

/** The reply and its thread, or why it is not sent (already sent, failed, not WhatsApp). */
async function loadReply(
  tx: StoreTx,
  job: InboxWhatsappJob,
): Promise<PendingWhatsappReply | string> {
  const [m] = await tx
    .select()
    .from(inboxMessage)
    .where(and(eq(inboxMessage.id, job.messageId), eq(inboxMessage.storeId, job.storeId)))
  if (!m) return 'no_message'
  if ((m.sender !== 'staff' && m.sender !== 'ai') || (m.kind !== 'text' && m.kind !== 'template')) {
    return 'not_a_reply'
  }
  let template: InboxTemplate | undefined
  if (m.kind === 'template') {
    const parsed = InboxTemplateSchema.safeParse(
      (m.payload as Record<string, unknown> | null)?.template,
    )
    if (!parsed.success) return 'no_template'
    template = parsed.data
  }
  if (m.externalId) return 'already_sent'
  if (m.deliveryStatus !== 'sending') return 'not_pending'
  const [c] = await tx
    .select({
      channel: inboxConversation.channel,
      externalThreadId: inboxConversation.externalThreadId,
    })
    .from(inboxConversation)
    .where(eq(inboxConversation.id, m.conversationId))
  if (c?.channel !== 'whatsapp' || !c.externalThreadId) return 'not_whatsapp'
  return { conversationId: m.conversationId, to: c.externalThreadId, body: m.body, template }
}

/** Saves the outcome on a message still `sending`; answers the staff events for the change. */
async function saveReply(
  tx: StoreTx,
  job: InboxWhatsappJob,
  outcome: Exclude<WhatsappSendOutcome, { kind: 'retry' }>,
): Promise<InboxPublish[]> {
  const patch =
    outcome.kind === 'sent'
      ? { externalId: outcome.externalId, deliveryStatus: 'sent' }
      : {
          deliveryStatus: 'failed',
          payload: sql`coalesce(${inboxMessage.payload}, '{}'::jsonb) || ${JSON.stringify({
            whatsappError: { code: outcome.code, message: outcome.message },
          })}::jsonb`,
        }
  const [row] = await tx
    .update(inboxMessage)
    .set(patch)
    .where(
      and(
        eq(inboxMessage.id, job.messageId),
        eq(inboxMessage.deliveryStatus, 'sending'),
        isNull(inboxMessage.externalId),
      ),
    )
    .returning()
  if (!row) return []
  return [
    {
      channel: inboxChannels.store(job.storeId),
      event: { type: 'message', conversationId: row.conversationId, message: messageView(row) },
    },
  ]
}

/** The store's sending channels (`storeNotificationChannels` with the store's registry). */
export type StoreChannels = (tx: StoreTx, storeId: string) => Promise<NotificationChannel[]>

/** The real seam: each step in its own short store transaction; Meta is called between them. */
export function inboxWhatsappDbIo(db: Db, channels: StoreChannels): InboxWhatsappIo {
  return {
    load: (job) => withStore(db, job.storeId, (tx) => loadReply(tx, job)),
    channel: (storeId) =>
      withStore(db, storeId, async (tx) => whatsappTextChannel(await channels(tx, storeId))),
    save: (job, outcome) => withStore(db, job.storeId, (tx) => saveReply(tx, job, outcome)),
  }
}
