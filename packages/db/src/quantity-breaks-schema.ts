import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { type DiscountTier, discount, newId, store } from './schema'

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

/** One tier's free gift: which product (the shopper picks its colour or size) and how many. */
export type QuantityBreakTierGift = { quantity: number; productId: string; count: number }

/** A deal's free gift (phase 2); null on the deal: no gift. */
export type QuantityBreakGift = {
  enabled: boolean
  /** Per tier; a tier left out gets no gift. */
  tiers: QuantityBreakTierGift[]
  /** Lower tiers show "Unlocks at 3 pads" for the next tier's gift. */
  showLocked: boolean
  /** The line under the tier, e.g. "Free glass skates set"; empty: the product's name. */
  line: string
  /** The tag on the card's edge, e.g. "FREE GIFT"; empty: none. */
  tag: string
}

/** One paid add-on: its product and its deal price (the same three ways a tier is priced). */
export type QuantityBreakAddonItem = {
  productId: string
  method: 'percent' | 'fixed' | 'price'
  value: number
}

/** A deal's add-on offer (phase 2): tick boxes under the tiers, never ticked when the page opens. */
export type QuantityBreakAddon = {
  enabled: boolean
  items: QuantityBreakAddonItem[]
  /** The smallest tier that shows it; null: every tier. */
  fromQuantity: number | null
  title: string
  line: string
  tag: string
}

/** Version B of a deal's A/B test: no deal at all, or other tiers (with or without A's extras). */
export type QuantityBreakVersionB =
  | { kind: 'none' }
  | { kind: 'deal'; tiers: DiscountTier[]; gift: boolean; addon: boolean }

/** A deal's A/B test (phase 2); null: never tested. */
export type QuantityBreakAbTest = {
  /** The split's salt: a new test is a new split. */
  id: string
  status: 'running' | 'ended'
  startedAt: string
  endedAt: string | null
  metric: 'revenue' | 'orders'
  b: QuantityBreakVersionB
  /** The version the merchant kept when the test ended. */
  kept: 'a' | 'b' | null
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
    /** Phase 2 (0324); null on every phase 1 deal, which then behaves as before. */
    gift: jsonb('gift').$type<QuantityBreakGift>(),
    addon: jsonb('addon').$type<QuantityBreakAddon>(),
    abTest: jsonb('ab_test').$type<QuantityBreakAbTest>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('quantity_break_deal_store_discount').on(t.storeId, t.discountId)],
)

/** One visitor's version in one A/B test, written the first time they see the deal (0324). */
export const quantityBreakAbVisit = pgTable(
  'quantity_break_ab_visit',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    dealId: uuid('deal_id')
      .notNull()
      .references(() => quantityBreakDeal.id, { onDelete: 'cascade' }),
    testId: uuid('test_id').notNull(),
    visitorId: text('visitor_id').notNull(),
    arm: text('arm').$type<'a' | 'b'>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('quantity_break_ab_visit_visitor').on(t.storeId, t.testId, t.visitorId)],
)
