/**
 * SOURCE OF TRUTH KEYWORDS: bundle cost, unit cost at sale, made from other items cost
 * WHAT:  The unit cost a sold line snapshots: the variant's own cost, or for a bundle with no
 *        own cost, the sum of its components' costs × quantity (null while any component has
 *        no cost, so Profit says "no cost" instead of counting the bundle as cheaper).
 * WHY:   A combo (Hub + Short + Long) is rarely given a cost of its own; its parts are.
 * WHERE: Every place that writes `order_line.cost_at_sale_paise` from the variant
 *        (place-order-load, edit, drafts, sale-cost-backfill).
 */
import type { SQLWrapper } from 'drizzle-orm'
import { sql } from 'drizzle-orm'

/** SQL for the unit cost of the variant whose id is `variantId` (a column or a value). */
export function unitCostSql(variantId: SQLWrapper | string) {
  return sql<number | null>`coalesce(
    (select bv.cost_paise from variant bv where bv.id = ${variantId}),
    (select case when count(*) > 0 and count(cv.cost_paise) = count(*)
       then sum(cv.cost_paise::bigint * bc.quantity)::int end
     from variant_component bc
     left join variant cv on cv.id = bc.component_variant_id
     where bc.variant_id = ${variantId}))`.mapWith((v: unknown) => (v == null ? null : Number(v)))
}
