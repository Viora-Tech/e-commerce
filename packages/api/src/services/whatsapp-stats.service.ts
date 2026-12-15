import { countsAsOrder, newMoney } from '@commerce/core'
import { inboxConversation, inboxMessage, notification, order, type StoreTx } from '@commerce/db'
import { and, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm'

const WHATSAPP = 'whatsapp'
const DAY_MS = 24 * 60 * 60 * 1000

/** One period's WhatsApp figures for Apps → WhatsApp → Home. */
export type WhatsappPeriodStats = {
  /** Accepted by Meta (`status = sent`). */
  sent: number
  /** Meta reported delivered or read. */
  delivered: number
  read: number
  /** Refused by Meta, at send time or in a later report. */
  failed: number
  /** Customer messages that came into Inbox on WhatsApp. */
  replies: number
  /** Orders placed from carts a WhatsApp cart reminder went to, after it went (paise). */
  recoveredPaise: number
  recoveredOrders: number
}

async function periodStats(tx: StoreTx, from: Date, to: Date): Promise<WhatsappPeriodStats> {
  const inRange = and(
    eq(notification.channel, WHATSAPP),
    gte(notification.createdAt, from),
    lt(notification.createdAt, to),
  )
  const [counts] = await tx
    .select({
      sent: sql<number>`count(*) filter (where ${notification.status} = 'sent')::int`,
      delivered: sql<number>`count(*) filter (where ${notification.deliveryStatus} in ('delivered', 'read'))::int`,
      read: sql<number>`count(*) filter (where ${notification.deliveryStatus} = 'read')::int`,
      failed: sql<number>`count(*) filter (where ${notification.status} = 'failed' or ${notification.deliveryStatus} = 'failed')::int`,
    })
    .from(notification)
    .where(inRange)
  const [replies] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(inboxMessage)
    .innerJoin(inboxConversation, eq(inboxConversation.id, inboxMessage.conversationId))
    .where(
      and(
        eq(inboxConversation.channel, WHATSAPP),
        eq(inboxMessage.sender, 'shopper'),
        gte(inboxMessage.createdAt, from),
        lt(inboxMessage.createdAt, to),
      ),
    )
  const reminders = tx
    .select({ cartId: notification.cartId })
    .from(notification)
    .where(
      and(inRange, eq(notification.template, 'checkout_recovery'), eq(notification.status, 'sent')),
    )
  const [recovered] = await tx
    .select({
      paise: sql<number>`coalesce(sum(${newMoney(order.totalPaise)}), 0)::bigint`,
      orders: sql<number>`count(*)::int`,
    })
    .from(order)
    .where(
      and(
        inArray(order.cartId, reminders),
        ne(order.status, 'draft'),
        ne(order.status, 'cancelled'),
        countsAsOrder,
      ),
    )
  return {
    sent: counts?.sent ?? 0,
    delivered: counts?.delivered ?? 0,
    read: counts?.read ?? 0,
    failed: counts?.failed ?? 0,
    replies: replies?.n ?? 0,
    recoveredPaise: Number(recovered?.paise ?? 0),
    recoveredOrders: recovered?.orders ?? 0,
  }
}

/**
 * Apps → WhatsApp → Home: messages sent, delivered, read and failed, customer replies in Inbox,
 * and revenue from carts a WhatsApp reminder brought back, for the last `days` and the same
 * length before it (for the change arrows). Read from the notification log every send writes.
 */
export async function whatsappStats(tx: StoreTx, input: { days: number }, now = new Date()) {
  const to = now
  const from = new Date(to.getTime() - input.days * DAY_MS)
  const before = new Date(from.getTime() - input.days * DAY_MS)
  // One after the other: both read on the request's one transaction.
  const current = await periodStats(tx, from, to)
  const previous = await periodStats(tx, before, from)
  return { days: input.days, current, previous }
}
