import { jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { newId, store } from './schema'

/**
 * One "scan a new code" save from the phone app that went through (0318), with the answer it got.
 * The same `request_id` again (lost answer, double tap) gets that answer, so stock and serial
 * numbers are never added twice. Written by `@commerce/core` inventory/stock-request.ts only.
 */
export const stockRequest = pgTable(
  'stock_request',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    /** Made by the phone once per save. */
    requestId: uuid('request_id').notNull(),
    /** Which call it was, so an id of one call never answers another. */
    kind: text('kind').notNull(),
    /** SHA-256 of what was asked: the same id with something else is refused. */
    inputHash: text('input_hash').notNull(),
    answer: jsonb('answer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('stock_request_request').on(t.storeId, t.requestId)],
)
