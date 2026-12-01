import { boolean, date, index, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { newId, store } from './schema'

/*
 * Analytics targets (0285): Shopify's "Create target" on the Analytics dashboard. The progress is
 * never stored; the API reads it from the same figures as the dashboard each time.
 */

/**
 * SOURCE OF TRUTH: analyticsTarget
 * WHAT:  A goal for one dashboard metric over a period ("Dec target": gross sales ₹5,00,000 in
 *        December). `metric` is a `TARGET_METRICS` key from `@commerce/core/home-metrics`;
 *        `target_value` is in the metric's own unit (paise for money, a count, or a percentage).
 * WHY:   `on_dashboard` is Shopify's "Add to dashboard" switch: off keeps the target but hides
 *        its card. Store-wide, like saved reports; `created_by` is the member who made it.
 */
export const analyticsTarget = pgTable(
  'analytics_target',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    name: text('name').notNull(),
    metric: text('metric').notNull(),
    targetValue: numeric('target_value', { precision: 18, scale: 2 }).notNull(),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    onDashboard: boolean('on_dashboard').notNull().default(true),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('analytics_target_store_period').on(t.storeId, t.periodStart)],
)
