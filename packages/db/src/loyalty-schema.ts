import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { customer, newId, order, product, store } from './schema'
import { storeCreditEntry } from './store-credit-schema'

/*
 * Loyalty points app: why each point came or went. The points themselves are store credit
 * (1 point = ₹1, a `loyalty` line on the customer's balance); this ledger holds the reason, the
 * points still waiting for an order's return window, and the one-per-thing guarantees.
 */

/**
 * Why points moved: an order earned them, a review, a birthday, staff, or an order taking them
 * back (v1); an earning rule, a reward redeemed or cancelled (points back), a referral, points
 * running out, a balance import or a reset (v2).
 */
export const LOYALTY_SOURCES = [
  'order',
  'review',
  'birthday',
  'adjustment',
  'reversal',
  'rule',
  'redemption',
  'redemption_refund',
  'referral',
  'expiry',
  'import',
  'reset',
] as const

/** `pending`: waiting to be credited. `credited`: on the balance. `cancelled`: never credited. */
export const LOYALTY_STATUSES = ['pending', 'credited', 'cancelled'] as const

/** How an order's points were worked out when it earned them. */
export type LoyaltyEarnTerms = {
  /** Points per ₹100 (a fraction only when worked out later for an entry made before 0314). */
  pointsPer100: number
  includeShipping: boolean
  includeTaxes: boolean
  excludeTags: string[]
}

const at = (name: string) => timestamp(name, { withTimezone: true })

export const loyaltyEntry = pgTable(
  'loyalty_entry',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customer.id, { onDelete: 'cascade' }),
    source: text('source', { enum: LOYALTY_SOURCES }).notNull(),
    status: text('status', { enum: LOYALTY_STATUSES }).notNull(),
    /** Points, signed: a `reversal` or a staff removal is negative. Worked out again at credit time. */
    points: integer('points').notNull(),
    orderId: uuid('order_id').references(() => order.id, { onDelete: 'set null' }),
    /** For a `review`: the product reviewed (once per customer and product). */
    productId: uuid('product_id').references(() => product.id, { onDelete: 'set null' }),
    /** For a `birthday`: the year it was given (once per customer and year). */
    year: integer('year'),
    /** In words, for the admin's history. */
    reason: text('reason').notNull(),
    staffEmail: text('staff_email'),
    /** When a pending entry may be credited (an order's return window over). */
    availableAt: at('available_at').notNull().defaultNow(),
    creditedAt: at('credited_at'),
    /** The store credit line that carried the points. */
    storeCreditEntryId: uuid('store_credit_entry_id').references(() => storeCreditEntry.id),
    /** When these points run out (the store credit line's expiry); null never. */
    expiresAt: at('expires_at'),
    /** When the "points expiring soon" email went out for this entry. */
    remindedAt: at('reminded_at'),
    /** v2: the earning rule that gave these points. */
    ruleId: uuid('rule_id'),
    /** v2: a once-only key per customer (`signup`, `social:instagram`, `visit:2026-11-24`...). */
    earnKey: text('earn_key'),
    /** v2: the reward redemption these points paid for or came back from. */
    redemptionId: uuid('redemption_id'),
    referralId: uuid('referral_id'),
    campaignId: uuid('campaign_id'),
    /** v2, order points: tier × campaign multiplier (basis points) fixed at delivery. */
    multiplierBp: integer('multiplier_bp'),
    /** v2, order points: a campaign's fixed bonus added on top. */
    bonusPoints: integer('bonus_points'),
    /** Order points: the earning rule fixed at delivery (0314); null on older entries. */
    earnTerms: jsonb('earn_terms').$type<LoyaltyEarnTerms>(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('loyalty_entry_order_once')
      .on(t.storeId, t.orderId)
      .where(sql`${t.source} = 'order'`),
    uniqueIndex('loyalty_entry_review_once')
      .on(t.storeId, t.customerId, t.productId)
      .where(sql`${t.source} = 'review'`),
    uniqueIndex('loyalty_entry_birthday_once')
      .on(t.storeId, t.customerId, t.year)
      .where(sql`${t.source} = 'birthday'`),
    uniqueIndex('loyalty_entry_earn_once')
      .on(t.storeId, t.customerId, t.earnKey)
      .where(sql`${t.earnKey} is not null`),
    index('loyalty_entry_customer').on(t.storeId, t.customerId, t.createdAt),
    index('loyalty_entry_due').on(t.storeId, t.status, t.availableAt),
    check('loyalty_entry_points_nonzero', sql`${t.points} <> 0`),
    check(
      'loyalty_entry_source_check',
      sql`${t.source} in ('order', 'review', 'birthday', 'adjustment', 'reversal', 'rule', 'redemption', 'redemption_refund', 'referral', 'expiry', 'import', 'reset')`,
    ),
    check('loyalty_entry_status_check', sql`${t.status} in ('pending', 'credited', 'cancelled')`),
  ],
)
