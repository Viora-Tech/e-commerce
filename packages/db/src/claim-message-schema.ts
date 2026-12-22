import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { returnRequest } from './returns-schema'
import { newId, store } from './schema'

/**
 * One message on a warranty claim's thread (0322): the shop or the customer wrote it. Status
 * changes are not stored here; the thread shows them from the claim's own step times.
 * `readByCustomerAt` / `readByShopAt` drive the unread counts on each side. Written by
 * `@commerce/core` returns/claim-messages.ts only.
 */
export const claimMessage = pgTable(
  'claim_message',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    claimId: uuid('claim_id')
      .notNull()
      .references(() => returnRequest.id, { onDelete: 'cascade' }),
    author: text('author', { enum: ['shop', 'customer'] }).notNull(),
    /** The team member who wrote a shop message; null for the customer (or a deleted member). */
    staffUserId: text('staff_user_id'),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    readByCustomerAt: timestamp('read_by_customer_at', { withTimezone: true }),
    readByShopAt: timestamp('read_by_shop_at', { withTimezone: true }),
  },
  (t) => [
    index('claim_message_claim').on(t.claimId, t.createdAt),
    /* The Returns list's dot: customer replies the shop has not read yet. */
    index('claim_message_shop_unread')
      .on(t.storeId, t.claimId)
      .where(sql`${t.author} = 'customer' and ${t.readByShopAt} is null`),
    check('claim_message_author_check', sql`${t.author} in ('shop', 'customer')`),
    check('claim_message_body_check', sql`char_length(${t.body}) between 1 and 2000`),
  ],
)
