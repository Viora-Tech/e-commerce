import { loadEnv, settingsSecret } from '@commerce/config'
import {
  CommerceError,
  ConfirmationResentTooSoon,
  noteChatPaymentReminder,
  noteWhatsappChat,
  ORDER_PREVIEW_TEMPLATES,
  permissions,
  previewOrderMessage,
  REMINDER_CHANNELS,
  RESEND_CONFIRMATION_BULK_MAX,
  ReminderTooSoon,
  requestBalance,
  requestOnlinePayment,
  resendOrderConfirmation,
  sendManualPaymentReminder,
  sendOrderLink,
  storeNotificationChannels,
  WHATSAPP_CHAT_TEMPLATES,
  whatsappChatContext,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import { customMessage } from './custom-message'
import { assertNotImported } from './imported-order'

/** The store's WhatsApp channel (Meta Cloud API) for order messages, or null when none is set up. */
async function storeWhatsappChannel(tx: Parameters<typeof storeRegistries>[0], storeId: string) {
  const { notifications } = await storeRegistries(tx, storeId)
  const channels = await storeNotificationChannels(tx, storeId, {
    registry: notifications,
    settingsSecret: settingsSecret(),
  })
  return channels.find((c) => c.requires === 'phone') ?? null
}

/** Whether the store has a WhatsApp channel (Meta Cloud API) set up to send order messages. */
export async function storeHasWhatsapp(tx: Parameters<typeof storeRegistries>[0], storeId: string) {
  return (await storeWhatsappChannel(tx, storeId)) !== null
}

/** Messages staff send by hand from an order, mounted flat on `orders` (`orders.requestBalance`, ...). */
export const orderMessageRoutes = {
  /**
   * The email (and WhatsApp text) a hand-sent message would carry for this order, filled with
   * the order's own details, for the "Review email" dialog before Send. Nothing is sent.
   */
  previewMessage: can(permissions.ORDERS_READ)
    .input(
      z.object({
        orderId: z.uuid(),
        template: z.enum(ORDER_PREVIEW_TEMPLATES),
        custom: customMessage,
      }),
    )
    .handler(async ({ context, input }) => {
      // WhatsApp only shows when the store has a WhatsApp channel set up, as that channel sends it.
      const whatsapp = await storeWhatsappChannel(context.tx, context.scope.storeId)
      const preview = await previewOrderMessage(
        { storeId: context.scope.storeId, tx: context.tx },
        input,
        {
          storefrontUrl: loadEnv(process.env).STOREFRONT_URL,
          settingsSecret: settingsSecret(),
          whatsapp,
        },
      )
      if (!preview) throw new ORPCError('NOT_FOUND', { message: 'Order not found' })
      return preview
    }),

  /**
   * Ask the shopper for a deposit pre-order's balance: email and WhatsApp
   * (when set up) with a signed pay link. Can be sent again; reminders and
   * the store's unpaid-balance rule count from the first request.
   */
  requestBalance: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid(), custom: customMessage }))
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.orderId })
      try {
        return await requestBalance(
          { storeId: context.scope.storeId, tx: context.tx },
          input.orderId,
          { author: context.session.user.email, custom: input.custom },
        )
      } catch (err) {
        if (err instanceof CommerceError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /**
   * "Send payment reminder" on an unpaid UPI / bank transfer order: by email, WhatsApp (when
   * set up) or both (the default), with the QR and bank details. At most once every 6 hours.
   */
  sendPaymentReminder: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        orderId: z.uuid(),
        custom: customMessage,
        channel: z.enum(REMINDER_CHANNELS).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      await assertNotImported(context.tx, { orderId: input.orderId })
      try {
        return await sendManualPaymentReminder(
          { storeId: context.scope.storeId, tx: context.tx },
          input.orderId,
          {
            author: context.session.user.email,
            custom: input.custom,
            channel: input.channel,
            whatsapp: await storeHasWhatsapp(context.tx, context.scope.storeId),
          },
        )
      } catch (err) {
        if (err instanceof ReminderTooSoon) {
          throw new ORPCError('TOO_MANY_REQUESTS', {
            message: err.message,
            data: { nextAt: err.nextAt.toISOString() },
          })
        }
        if (err instanceof CommerceError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /**
   * "Send order link": the signed link to the order's page, by email and WhatsApp (when set up).
   * Can be sent again; the timeline records each send.
   */
  sendOrderLink: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid(), custom: customMessage }))
    .handler(async ({ context, input }) => {
      try {
        return await sendOrderLink(
          { storeId: context.scope.storeId, tx: context.tx },
          input.orderId,
          {
            author: context.session.user.email,
            custom: input.custom,
          },
        )
      } catch (err) {
        if (err instanceof CommerceError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /**
   * "Resend order confirmation": the order's confirmation again (`order_placed`, plus
   * `payment_received` for an order paid after placing), by email and WhatsApp (when set up),
   * even though it went before. At most once every 5 minutes per order; the timeline says who.
   */
  resendConfirmation: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid(), custom: customMessage }))
    .handler(async ({ context, input }) => {
      try {
        return await resendOrderConfirmation(
          { storeId: context.scope.storeId, tx: context.tx },
          input.id,
          {
            author: context.session.user.email,
            staffName: context.session.user.name,
            whatsapp: await storeHasWhatsapp(context.tx, context.scope.storeId),
            custom: input.custom,
          },
        )
      } catch (err) {
        if (err instanceof ConfirmationResentTooSoon) {
          throw new ORPCError('TOO_MANY_REQUESTS', {
            message: err.message,
            data: { nextAt: err.nextAt.toISOString() },
          })
        }
        if (err instanceof CommerceError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /**
   * The orders list's bulk "Resend order confirmation" (up to 50): each order as
   * `resendConfirmation`. Orders it does not apply to (cancelled, no contact, resent in the last
   * 5 minutes) are skipped with the reason, never failing the rest.
   */
  resendConfirmationMany: can(permissions.ORDERS_WRITE)
    .input(z.object({ ids: z.array(z.uuid()).min(1).max(RESEND_CONFIRMATION_BULK_MAX) }))
    .handler(async ({ context, input }) => {
      const ctx = { storeId: context.scope.storeId, tx: context.tx }
      const whatsapp = await storeHasWhatsapp(context.tx, context.scope.storeId)
      const skipped: Array<{ id: string; reason: string }> = []
      let sent = 0
      for (const id of new Set(input.ids)) {
        try {
          await resendOrderConfirmation(ctx, id, {
            author: context.session.user.email,
            staffName: context.session.user.name,
            whatsapp,
          })
          sent += 1
        } catch (err) {
          // Refused before anything was written for this order: a skip, the rest go on.
          if (err instanceof CommerceError) skipped.push({ id, reason: err.message })
          else throw err
        }
      }
      return { sent, skipped }
    }),

  /**
   * "Ask to pay online" on an unpaid cash on delivery order (e.g. no courier takes COD to the PIN):
   * the shopper gets their order page link to pay through the store's gateway, by email and
   * WhatsApp (when set up). The order stays COD until paid; one reminder follows after two days.
   */
  requestOnlinePayment: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid(), custom: customMessage }))
    .handler(async ({ context, input }) => {
      try {
        return await requestOnlinePayment(
          { storeId: context.scope.storeId, tx: context.tx },
          input.orderId,
          { author: context.session.user.email, custom: input.custom },
        )
      } catch (err) {
        if (err instanceof CommerceError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /**
   * The merchant opened the payment reminder in their own WhatsApp (a wa.me chat, connected or
   * not): records it on the order timeline. Nothing is sent from the platform.
   */
  notePaymentReminderChat: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      const noted = await noteChatPaymentReminder(
        { storeId: context.scope.storeId, tx: context.tx },
        input.orderId,
        { author: context.session.user.email },
      )
      return { noted }
    }),

  /**
   * "WhatsApp" click to chat on an order, draft or abandoned checkout: the phone, names and
   * signed links the admin types the chat from. Works with no WhatsApp channel connected.
   */
  whatsappChat: can(permissions.ORDERS_READ)
    .input(z.object({ kind: z.enum(['order', 'checkout']), id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const chat = await whatsappChatContext(
        { storeId: context.scope.storeId, tx: context.tx },
        input,
        { storefrontUrl: loadEnv(process.env).STOREFRONT_URL, settingsSecret: settingsSecret() },
      )
      if (!chat) throw new ORPCError('NOT_FOUND', { message: 'Not found' })
      return chat
    }),

  /**
   * The merchant opened a click-to-chat WhatsApp: "Opened WhatsApp chat (<message>)" on the
   * order's timeline (a checkout's: its customer's, when signed in). Nothing is sent from here.
   */
  noteWhatsappChat: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        kind: z.enum(['order', 'checkout']),
        id: z.uuid(),
        template: z.enum(WHATSAPP_CHAT_TEMPLATES),
      }),
    )
    .handler(async ({ context, input }) => {
      const noted = await noteWhatsappChat(
        { storeId: context.scope.storeId, tx: context.tx },
        { kind: input.kind, id: input.id },
        { template: input.template, author: context.session.user.email },
      )
      return { noted }
    }),
}
