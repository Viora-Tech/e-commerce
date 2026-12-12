/** SOURCE OF TRUTH: staff replies in Inbox — WHAT: staffSend (a reply, a product, a discount or an order card; on a WhatsApp thread, text queued to go out on WhatsApp inside the 24-hour window, or an approved template at any time) and which discounts may be shared / WHY: split out of conversations.ts; the admin API and the AI assist send through it */
import { discount, inboxConversation, media, product } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { insertOutboxEvent } from '../outbox/write'
import { MESSAGE_MAX, PRODUCTS_PER_CARD_MAX, STAFF_MESSAGE_KINDS } from './constants'
import { loadConversation } from './conversations'
import {
  appendMessage,
  type InboxConversationRow,
  InboxError,
  type InboxMessageRow,
} from './messages'
import { InboxTemplateSchema } from './whatsapp-template-fill'
import {
  sendsToWhatsapp,
  WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP,
  WHATSAPP_TEXT_ONLY,
  WHATSAPP_WINDOW_CLOSED,
  whatsappReplyOpen,
} from './whatsapp-window'

export const StaffSendSchema = z.object({
  conversationId: z.uuid(),
  kind: z.enum(STAFF_MESSAGE_KINDS).default('text'),
  body: z.string().max(MESSAGE_MAX).default(''),
  /** Product card: up to 3 products. */
  productIds: z.array(z.uuid()).min(1).max(PRODUCTS_PER_CARD_MAX).optional(),
  /** Discount card: an active code. */
  discountId: z.uuid().optional(),
  /** Image: an uploaded media row. */
  mediaId: z.uuid().optional(),
  /** Template (WhatsApp threads only): the approved template, its values; `body` is the filled text. */
  template: InboxTemplateSchema.optional(),
  clientId: z.string().min(8).max(64).optional(),
})
export type StaffSendInput = z.input<typeof StaffSendSchema>

/** A code is shareable while it is on, has a code, and is inside its dates. */
export function isShareableDiscount(
  d: {
    kind: string
    code: string | null
    status: string
    startsAt: Date | null
    endsAt: Date | null
  },
  now: Date = new Date(),
): boolean {
  return (
    d.kind === 'code' &&
    Boolean(d.code) &&
    d.status === 'active' &&
    (!d.startsAt || d.startsAt <= now) &&
    (!d.endsAt || d.endsAt > now)
  )
}

async function cardPayload(
  ctx: StoreContext,
  input: z.output<typeof StaffSendSchema>,
): Promise<Record<string, unknown> | null> {
  const invalid = (message: string) => new InboxError('INBOX_INVALID', message, ctx.storeId)
  if (input.kind === 'product') {
    const ids = [...new Set(input.productIds ?? [])]
    if (ids.length === 0) throw invalid('Pick at least one product')
    const found = await ctx.tx
      .select({ id: product.id })
      .from(product)
      .where(and(inArray(product.id, ids), eq(product.status, 'active')))
    if (found.length !== ids.length) throw invalid('Only active products can be shared')
    return { productIds: ids }
  }
  if (input.kind === 'discount') {
    if (!input.discountId) throw invalid('Pick a discount code')
    const [d] = await ctx.tx.select().from(discount).where(eq(discount.id, input.discountId))
    if (!d || !isShareableDiscount(d)) throw invalid('Only active discount codes can be shared')
    return { discountId: d.id, code: d.code }
  }
  if (input.kind === 'image') {
    if (!input.mediaId) throw invalid('Pick an image')
    const [m] = await ctx.tx
      .select({ id: media.id, url: media.url })
      .from(media)
      .where(eq(media.id, input.mediaId))
    if (!m) throw invalid('Image not found')
    return { mediaId: m.id, url: m.url }
  }
  if (input.kind === 'template') {
    if (!input.template) throw invalid('Pick an approved template')
    if (input.template.variables.some((v) => !v.trim()))
      throw invalid('Fill in every template value')
    return { template: input.template }
  }
  if (!input.body.trim()) throw invalid('Write a message')
  return null
}

/**
 * A WhatsApp thread takes text only inside Meta's 24-hour window after the customer's last
 * message, and an approved template at any time (Meta's rule: templates are how a business
 * starts or restarts a chat); anything else is refused before it is stored. Notes always pass.
 * A template outside WhatsApp is refused: other channels have no templates.
 */
export function assertWhatsappSendable(
  conversation: Pick<InboxConversationRow, 'channel' | 'sessionExpiresAt'>,
  kind: string,
  storeId: string,
  now: Date = new Date(),
): void {
  if (kind === 'template' && conversation.channel !== 'whatsapp') {
    throw new InboxError('INBOX_INVALID', WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP, storeId)
  }
  if (!sendsToWhatsapp(conversation.channel, kind)) return
  if (kind === 'template') return
  if (kind !== 'text') throw new InboxError('INBOX_INVALID', WHATSAPP_TEXT_ONLY, storeId)
  if (!whatsappReplyOpen(conversation, now)) {
    throw new InboxError('INBOX_WHATSAPP_WINDOW_CLOSED', WHATSAPP_WINDOW_CLOSED, storeId)
  }
}

/**
 * A staff reply or note. Replying to a closed conversation opens it again; a blocked one
 * refuses (unblock first). Notes stay staff-only and change no counter the shopper sees. On a
 * WhatsApp thread the reply is stored as `sending` with an `inbox.whatsapp_reply` outbox row in
 * the same transaction; the worker sends it (`whatsapp-send.ts`), never this request.
 */
export async function staffSend(
  ctx: StoreContext,
  raw: StaffSendInput,
  userId: string,
): Promise<{ conversation: InboxConversationRow; message: InboxMessageRow; created: boolean }> {
  const input = StaffSendSchema.parse(raw)
  const conversation = await loadConversation(ctx.tx, ctx.storeId, input.conversationId)
  if (conversation.status === 'blocked' && input.kind !== 'note') {
    throw new InboxError('INBOX_BLOCKED', 'Unblock this conversation to reply', ctx.storeId)
  }
  assertWhatsappSendable(conversation, input.kind, ctx.storeId)
  const toWhatsapp = sendsToWhatsapp(conversation.channel, input.kind)
  const payload = await cardPayload(ctx, input)
  const { message, created } = await appendMessage(ctx.tx, ctx.storeId, conversation, {
    sender: 'staff',
    kind: input.kind,
    body:
      input.kind === 'template'
        ? input.body.trim() || (input.template?.name ?? '')
        : input.body.trim(),
    payload,
    memberUserId: userId,
    clientId: input.clientId ?? null,
    deliveryStatus: toWhatsapp ? 'sending' : null,
  })
  if (created && toWhatsapp) {
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'inbox.whatsapp_reply', {
      conversationId: conversation.id,
      messageId: message.id,
    })
  }
  if (created && conversation.status === 'closed' && input.kind !== 'note') {
    await ctx.tx
      .update(inboxConversation)
      .set({ status: 'open', closedAt: null, closedBy: null })
      .where(eq(inboxConversation.id, conversation.id))
  }
  return {
    conversation: await loadConversation(ctx.tx, ctx.storeId, conversation.id),
    message,
    created,
  }
}
