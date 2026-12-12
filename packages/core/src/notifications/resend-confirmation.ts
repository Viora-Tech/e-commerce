/** SOURCE OF TRUTH: "Resend order confirmation" — WHAT: staff send a placed order's confirmation again (`order_placed`, plus `payment_received` for an order paid after it was placed), past the one-per-template rule, at most once every 5 minutes, and the timeline records who / WHY: orders placed while email was not set up got no message at all (#2572–#2581, 10–12 Dec 2026) and the consumed events never resend */
import { order, orderNote } from '@commerce/db'
import type { CustomMessage } from '@commerce/notifications'
import { and, desc, eq, gt, like } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { paysOnlineAtCheckout } from '../order/aggregate-status'
import { confirmationResendBlock } from '../order/edit-rules'
import { insertOutboxEvent } from '../outbox/write'
import { messageOn } from './deliver'

/** Shortest gap between two resends for one order. */
export const RESEND_CONFIRMATION_MINUTES = 5
/** Most orders one bulk resend takes. */
export const RESEND_CONFIRMATION_BULK_MAX = 50

const MINUTE_MS = 60_000
const NOTE_PREFIX = 'Order confirmation resent'

/** The order timeline line for a resend; also how the 5-minute limit finds the last one. */
export const RESEND_CONFIRMATION_NOTE = (staff: string) => `${NOTE_PREFIX} by ${staff}`

/** Why a resend was refused; `code` lets a bulk run count skips apart from real failures. */
export class ConfirmationNotResendable extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('CONFIRMATION_NOT_RESENDABLE', message, { storeId })
  }
}

export class ConfirmationResentTooSoon extends CommerceError {
  /** When the next resend may go. */
  readonly nextAt: Date

  constructor(nextAt: Date, storeId?: string) {
    super(
      'CONFIRMATION_RESENT_TOO_SOON',
      `The confirmation for this order was resent less than ${RESEND_CONFIRMATION_MINUTES} minutes ago`,
      { storeId },
    )
    this.nextAt = nextAt
  }
}

/**
 * Queue the order's confirmation again: `order_placed`, and `payment_received` too when the
 * order was paid after it was placed (cash on delivery or a transfer marked paid; an online
 * checkout's confirmation already says it is paid, as at placement). The outbox rows are
 * repeatable, so delivery sends even to channels that sent the template before. Locks the order
 * row so two quick clicks send once; refuses within 5 minutes of the last resend.
 */
export async function resendOrderConfirmation(
  ctx: StoreContext,
  orderId: string,
  opts: {
    /** The staff member's email, stored as the note's author. */
    author: string
    /** The name the timeline line shows ("... resent by Asha"); the author when unset. */
    staffName?: string | undefined
    /** The store has a WhatsApp channel set up, so a phone alone is enough. */
    whatsapp: boolean
    custom?: CustomMessage | undefined
    now?: Date | undefined
  },
): Promise<{ templates: Array<'order_placed' | 'payment_received'> }> {
  const now = opts.now ?? new Date()
  const [o] = await ctx.tx
    .select({
      status: order.status,
      importedFrom: order.importedFrom,
      email: order.email,
      phone: order.phone,
      cartId: order.cartId,
      paymentMethod: order.paymentMethod,
      checkoutPaidAt: order.checkoutPaidAt,
    })
    .from(order)
    .where(eq(order.id, orderId))
    .for('update')
  if (!o) throw new ConfirmationNotResendable('Order not found', ctx.storeId)
  const block = confirmationResendBlock(o, opts.whatsapp)
  if (block) throw new ConfirmationNotResendable(block, ctx.storeId)
  if (!(await messageOn(ctx, 'order_placed'))) {
    throw new ConfirmationNotResendable(
      'Order confirmation is switched off in Settings › Notifications',
      ctx.storeId,
    )
  }
  const cutoff = new Date(now.getTime() - RESEND_CONFIRMATION_MINUTES * MINUTE_MS)
  const [last] = await ctx.tx
    .select({ at: orderNote.createdAt })
    .from(orderNote)
    .where(
      and(
        eq(orderNote.orderId, orderId),
        like(orderNote.body, `${NOTE_PREFIX} by %`),
        gt(orderNote.createdAt, cutoff),
      ),
    )
    .orderBy(desc(orderNote.createdAt))
    .limit(1)
  if (last) {
    throw new ConfirmationResentTooSoon(
      new Date(last.at.getTime() + RESEND_CONFIRMATION_MINUTES * MINUTE_MS),
      ctx.storeId,
    )
  }
  const templates: Array<'order_placed' | 'payment_received'> = ['order_placed']
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.placed_resent', {
    orderId,
    custom: opts.custom,
  })
  // Paid after placing: placement's own flow sent `payment_received` then, so it goes again.
  if (o.checkoutPaidAt && !paysOnlineAtCheckout(o)) {
    templates.push('payment_received')
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.paid_resent', { orderId })
  }
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId,
    body: RESEND_CONFIRMATION_NOTE(opts.staffName?.trim() || opts.author),
    author: opts.author,
    createdAt: now,
  })
  return { templates }
}
