import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { newId, store } from './schema'

/*
 * The Cart drawer & upsells app (`packages/core/src/cart-upsell/`): one row per cart drawer a
 * store designs. `draft` is the editor's working copy; `live` is what shoppers see, copied from
 * the draft on Publish (null until the first publish). Both hold a `CartDrawerConfig`
 * (`@commerce/core/cart-upsell`), validated by the app on every read and write. Phase 1 keeps
 * one row per store; A/B splits later add more.
 */
export const cartDrawer = pgTable(
  'cart_drawer',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    name: text('name').notNull().default('Default cart'),
    draft: jsonb('draft').$type<Record<string, unknown>>().notNull(),
    live: jsonb('live').$type<Record<string, unknown>>(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('cart_drawer_store').on(t.storeId)],
)
