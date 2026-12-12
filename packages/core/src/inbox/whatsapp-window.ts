/** SOURCE OF TRUTH: WhatsApp replies from Inbox, the pure rules — WHAT: the 24-hour reply window (`whatsappReplyOpen`), which staff messages go out on WhatsApp (`sendsToWhatsapp`, text inside the window, approved templates any time), the delivery statuses an Inbox WhatsApp message moves through and the send error kept on its payload / WHY: the server refuses and the admin composer disables on the same rule, without the database in the browser */

/** Free-form replies are allowed for 24 hours after the customer's last message (Meta's rule). */
export const WHATSAPP_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000

/** The server's refusal outside the window; the admin composer shows its own copy up front. */
export const WHATSAPP_WINDOW_CLOSED =
  "More than 24 hours since the customer's last message. Send an approved template instead."

/** A template sent into a thread that is not on WhatsApp. */
export const WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP = 'Templates can only be sent in WhatsApp chats.'

/** Cards and images are not sent to WhatsApp yet: the WhatsApp client sends text only. */
export const WHATSAPP_TEXT_ONLY = 'Only text replies can be sent on WhatsApp for now.'

/**
 * `inbox_message.delivery_status` of a message the business sent into a WhatsApp thread:
 * queued (`sending`), accepted by Meta (`sent`, its wamid saved as `external_id`), then Meta's
 * own reports (`delivered`, `read`), or `failed` with the reason on `payload.whatsappError`.
 */
export const INBOX_DELIVERY_STATUSES = ['sending', 'sent', 'delivered', 'read', 'failed'] as const
export type InboxDeliveryStatus = (typeof INBOX_DELIVERY_STATUSES)[number]

export const isDeliveryStatus = (v: unknown): v is InboxDeliveryStatus =>
  typeof v === 'string' && (INBOX_DELIVERY_STATUSES as readonly string[]).includes(v)

type WindowFacts = { channel: string; sessionExpiresAt: Date | string | null }

/**
 * Whether a free-form reply may go out now. Threads other than WhatsApp have no window. A
 * WhatsApp thread without a customer message (no `session_expires_at`) is closed.
 */
export function whatsappReplyOpen(c: WindowFacts, now: Date = new Date()): boolean {
  if (c.channel !== 'whatsapp') return true
  if (!c.sessionExpiresAt) return false
  const end = new Date(c.sessionExpiresAt).getTime()
  return Number.isFinite(end) && end > now.getTime()
}

/** A staff or AI message in a WhatsApp thread that the customer should get (notes stay inside). */
export const sendsToWhatsapp = (channel: string, kind: string): boolean =>
  channel === 'whatsapp' && kind !== 'note'

/** Why Meta refused a reply, as saved on the message's payload. */
export type WhatsappSendError = { code: number | null; message: string }

/** The send error saved on a message (`payload.whatsappError`), or null. */
export function whatsappSendErrorOf(
  payload: Record<string, unknown> | null | undefined,
): WhatsappSendError | null {
  const e = payload?.whatsappError
  if (!e || typeof e !== 'object') return null
  const { code, message } = e as Record<string, unknown>
  return {
    code: typeof code === 'number' ? code : null,
    message: typeof message === 'string' ? message : '',
  }
}
