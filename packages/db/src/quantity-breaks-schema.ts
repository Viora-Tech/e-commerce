import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { discount, newId, store } from './schema'

/** What a tier says on its card; its quantity and price live on the discount (`discount.tiers`). */
export type QuantityBreakTierText = {
  quantity: number
  /** "Pack of 2". */
  name: string
  /** The pill, e.g. "Save 10%"; `{saved}` is the amount saved. Empty: the saving itself. */
  label: string
  /** "Most popular"; empty shows none. */
  badge: string
}

/*
 * The Quantity breaks app (`packages/core/src/quantity-breaks/`): one row per deal. The deal's
 * money, products, dates and on/off live on the one automatic discount it owns (`discount_id`,
 * `managed_by = 'quantity-breaks'`), so checkout reads one rule; this row only holds its name for
 * the merchant and the words on its tier cards. Every save touches this row, which is what empties
 * the storefront's cache (the `discount` row itself changes with each use).
 */
export const quantityBreakDeal = pgTable(
  'quantity_break_deal',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    discountId: uuid('discount_id')
      .notNull()
      .references(() => discount.id, { onDelete: 'cascade' }),
    /** Only the merchant sees it; shoppers see the discount's title. */
    name: text('name').notNull(),
    tierTexts: jsonb('tier_texts').$type<QuantityBreakTierText[]>().notNull().default([]),
    /** The tier picked when the page opens. */
    defaultQuantity: integer('default_quantity').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('quantity_break_deal_store_discount').on(t.storeId, t.discountId)],
)
