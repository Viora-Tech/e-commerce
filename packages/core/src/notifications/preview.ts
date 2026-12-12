/** SOURCE OF TRUTH: hand-sent order message previews — WHAT: renders a draft invoice, balance request, payment reminder or order link exactly as delivery would, without sending / WHY: the "Review email" dialog must show what the customer will get */
import { notification, order } from '@commerce/db'
import {
  type ChannelPreview,
  type CustomMessage,
  type NotificationChannel,
  renderEmail,
  renderWhatsapp,
  type TemplateId,
} from '@commerce/notifications'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { storefrontOriginFor } from '../domains/origin'
import { balanceOwed } from '../preorder/balance'
import { balanceUrl } from '../preorder/balance-link'
import { buildCartTemplateData, buildTemplateData, messageOn } from './deliver'
import { draftInvoiceLink } from './draft-invoice-link'
import { storeEmailBrand } from './email-brand'
import { savedTemplateDesign } from './email-template-design'
import { messageDef } from './messages'
import { storeCreditTemplateData } from './store-credit-data'

/** The messages an admin sends by hand from an order, previewed before they go. */
export const ORDER_PREVIEW_TEMPLATES = [
  'draft_invoice',
  'balance_request',
  'payment_reminder',
  'order_link',
  'cod_pay_online',
  // "Resend order confirmation": the confirmation exactly as it goes again.
  'order_placed',
] as const satisfies readonly TemplateId[]
export type OrderPreviewTemplate = (typeof ORDER_PREVIEW_TEMPLATES)[number]

/** The store's WhatsApp channel, for its `preview`; null when the store has none. */
export type PreviewChannel = Pick<NotificationChannel, 'preview'> | null

/**
 * The WhatsApp message as the customer gets it: the channel's own preview (Meta: the approved
 * template filled in, which never carries the note), else the plain copy with the note on top.
 */
function whatsappAsSent(
  channel: NonNullable<PreviewChannel>,
  message: Parameters<NonNullable<NotificationChannel['preview']>>[0],
): ChannelPreview {
  return (
    channel.preview?.(message) ?? {
      text: renderWhatsapp(message.template, message.data).text,
      carriesNote: true,
    }
  )
}

/**
 * One order's message exactly as `deliverNotification` would fill it (same data, same links),
 * rendered but not sent: for the "Review email" dialog before a send. Null when the order is gone.
 */
export async function previewOrderMessage(
  ctx: StoreContext,
  input: { orderId: string; template: OrderPreviewTemplate; custom?: CustomMessage | undefined },
  /** `whatsapp`: the store's WhatsApp channel, so the WhatsApp message is shown too. */
  opts: { storefrontUrl: string; settingsSecret: string; whatsapp: PreviewChannel },
) {
  const origin = await storefrontOriginFor(ctx.tx, ctx.storeId, opts.storefrontUrl)
  const built = await buildTemplateData(ctx, input.orderId, origin, opts.settingsSecret)
  if (!built) return null
  let actionUrl: string | undefined
  if (input.template === 'balance_request') {
    const [o] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId))
    if (o && balanceOwed(o) > 0) actionUrl = balanceUrl(o.id, opts.settingsSecret, origin)
  }
  let reminder = false
  if (input.template === 'draft_invoice') {
    const link = await draftInvoiceLink(ctx, input.orderId, opts.settingsSecret, origin)
    actionUrl = link.actionUrl
    // Sent before: the next one goes out as a reminder (see `deliverNotification`).
    const [sent] = await ctx.tx
      .select({ id: notification.id })
      .from(notification)
      .where(
        and(
          eq(notification.orderId, input.orderId),
          eq(notification.template, 'draft_invoice'),
          eq(notification.status, 'sent'),
        ),
      )
      .limit(1)
    // A shopper's checkout draft always reads as "still waiting for your payment".
    reminder = link.fromCheckout || Boolean(sent)
  }
  // A draft invoice paid partly by store credit shows it, as the sent one does.
  const credit = await storeCreditTemplateData(ctx, input)
  // The store's saved design (Edit design), as the sent email will carry it.
  const design = (await savedTemplateDesign(ctx.tx, ctx.storeId, input.template)) ?? undefined
  const data = {
    ...built.data,
    ...credit,
    design,
    brand: await storeEmailBrand(ctx.tx, ctx.storeId),
    ...(actionUrl ? { actionUrl } : {}),
    ...(reminder ? { reminder: true } : {}),
    ...(input.custom ? { custom: input.custom } : {}),
  }
  const email = await renderEmail(input.template, data)
  // The template's own subject, so the dialog can prefill it and tell an edit apart.
  const defaultSubject = input.custom?.subject
    ? (
        await renderEmail(input.template, {
          ...built.data,
          ...credit,
          design,
          ...(reminder ? { reminder } : {}),
        })
      ).subject
    : email.subject
  const byWhatsapp = messageDef(input.template)?.channels.includes('whatsapp') ?? false
  const chat = byWhatsapp ? renderWhatsapp(input.template, data).text : null
  const sent =
    byWhatsapp && opts.whatsapp
      ? whatsappAsSent(opts.whatsapp, { to: built.to, template: input.template, data })
      : null
  return {
    to: built.to,
    subject: email.subject,
    defaultSubject,
    html: email.html,
    whatsapp: sent?.text ?? null,
    /** Whether the note reaches the customer by WhatsApp (an approved template has no room). */
    whatsappNote: sent?.carriesNote ?? false,
    /**
     * The same WhatsApp text for "Open in WhatsApp": the merchant's own wa.me chat, sent by hand.
     * Always there (WhatsApp connected or not), so click to chat never depends on the channel.
     */
    chatText: chat,
    /** Off in Settings → Notifications: sending does nothing, so the dialog says so. */
    on: await messageOn(ctx, input.template),
  }
}

/**
 * An abandoned checkout's reminder exactly as `deliverCartRecovery` would fill it (same cart,
 * same recovery link), rendered but not sent: for the "Review email" dialog. Null when the cart is gone.
 */
export async function previewCartRecovery(
  ctx: StoreContext,
  input: { cartId: string; custom?: CustomMessage | undefined },
  /** `actionUrl`: the signed recovery link; `whatsapp`: the store's WhatsApp channel. */
  opts: { actionUrl: string; whatsapp: PreviewChannel },
) {
  const template = 'checkout_recovery' as const
  const built = await buildCartTemplateData(ctx, input.cartId, opts.actionUrl)
  if (!built) return null
  const brand = await storeEmailBrand(ctx.tx, ctx.storeId)
  const design = (await savedTemplateDesign(ctx.tx, ctx.storeId, template)) ?? undefined
  const data = { ...built.data, brand, design, ...(input.custom ? { custom: input.custom } : {}) }
  const email = await renderEmail(template, data)
  const defaultSubject = input.custom?.subject
    ? (await renderEmail(template, { ...built.data, design })).subject
    : email.subject
  const sent = opts.whatsapp
    ? whatsappAsSent(opts.whatsapp, { to: built.to, template, data })
    : null
  return {
    to: built.to,
    subject: email.subject,
    defaultSubject,
    html: email.html,
    whatsapp: sent?.text ?? null,
    whatsappNote: sent?.carriesNote ?? false,
    // "Open in WhatsApp" with the reminder typed in, connected or not.
    chatText: renderWhatsapp(template, data).text,
    on: true,
  }
}
