import { sql } from 'drizzle-orm'
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { newId, order, store } from './schema'

/** Is the faulty item back: not yet, yes (with a date), or it is not coming back. */
export const REPLACEMENT_ITEM_STATES = ['waiting', 'received', 'not_returning'] as const

/**
 * "Mark as replacement" (0300): `orderId` replaces `replacesOrderId`, so the two read as one sale.
 * Written by `@commerce/core` order/replacement.ts only, which also keeps
 * `order.carried_over_paise` on the replacement in step.
 */
export const orderReplacement = pgTable(
  'order_replacement',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    /** The new order. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => order.id, { onDelete: 'cascade' }),
    /** The old order it replaces; may be an imported one. */
    replacesOrderId: uuid('replaces_order_id')
      .notNull()
      .references(() => order.id, { onDelete: 'cascade' }),
    reason: text('reason'),
    /** What the company (supplier) credited for the faulty item, before GST; null = none recorded. */
    supplierCreditPaise: integer('supplier_credit_paise'),
    itemState: text('item_state', { enum: REPLACEMENT_ITEM_STATES }).notNull().default('waiting'),
    itemReceivedOn: date('item_received_on', { mode: 'string' }),
    /** The staff member who linked them. */
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('order_replacement_order').on(t.orderId),
    uniqueIndex('order_replacement_replaces').on(t.replacesOrderId),
    index('order_replacement_store').on(t.storeId),
    check('order_replacement_not_self', sql`${t.orderId} <> ${t.replacesOrderId}`),
    check(
      'order_replacement_credit',
      sql`${t.supplierCreditPaise} is null or ${t.supplierCreditPaise} >= 0`,
    ),
    check(
      'order_replacement_item_state',
      sql`${t.itemState} in ('waiting', 'received', 'not_returning')`,
    ),
  ],
)
