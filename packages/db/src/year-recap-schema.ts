import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { v7 as uuidv7 } from 'uuid'
import { customer, store } from './schema'

/*
 * Year recap app (0327): one row per customer, year and channel the merchant chose to send the
 * recap link to. Rows are written when the merchant presses Send and confirms; the worker sends
 * them in batches from `send_at`, makes the customer's one-use code at that moment and records
 * the outcome. The unique key keeps a second press (or a retry) from messaging anyone twice.
 */

export type YearRecapSendStatus = 'queued' | 'sent' | 'failed' | 'skipped'

/**
 * SOURCE OF TRUTH: yearRecapSend
 * WHAT:  A customer's recap link going out on one channel: when, to where, the code it carried
 *        and how it went (`marketing_message` holds the tracked message itself).
 * WHY:   Sending is batched and retried; this row makes each customer get one message per channel.
 */
export const yearRecapSend = pgTable(
  'year_recap_send',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    year: integer('year').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customer.id, { onDelete: 'cascade' }),
    /** `email` or `whatsapp`. */
    channel: text('channel').notNull(),
    /** Email address, or E.164 digits for WhatsApp, as chosen at queue time. */
    to: text('to').notNull(),
    status: text('status').$type<YearRecapSendStatus>().notNull().default('queued'),
    /** Not sent before this. */
    sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
    /** The tracked marketing message, once one was made. */
    messageId: uuid('message_id'),
    /** The thank-you code the message carried; null when the store gives none. */
    code: text('code'),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('year_recap_send_status', sql`${t.status} in ('queued','sent','failed','skipped')`),
    check('year_recap_send_channel', sql`${t.channel} in ('email','whatsapp')`),
    uniqueIndex('year_recap_send_once').on(t.storeId, t.year, t.customerId, t.channel),
    index('year_recap_send_due').on(t.storeId, t.status, t.sendAt),
  ],
)
