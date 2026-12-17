/** SOURCE OF TRUTH: Quantity breaks numbers — WHAT: for a period and the one before it, the orders that used a tier, the added revenue (what the items beyond the first in each group were sold for), the average order with and without a tier, the share of orders holding a deal's product that took a tier, and the same per deal / WHY: read from what each order kept (`discount_usage.tiers`), so a deal edited later never rewrites its past; cancelled, test and unpaid orders are left out */
import type { DiscountUsageTier } from '@commerce/db'
import { sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { QUANTITY_BREAKS_MANAGER } from './schemas'

export type BreakTotals = {
  /** Every order placed in the period. */
  orders: number
  tierOrders: number
  addedPaise: number
  savedPaise: number
  /** Average order value; null without such an order. */
  averageWithPaise: number | null
  averageWithoutPaise: number | null
  /** Orders holding a live deal's product since that deal began, and those that took a tier. */
  eligibleOrders: number
  takeRate: number | null
}

export type DealNumbers = { orders: number; addedPaise: number; savedPaise: number }

export type QuantityBreakStats = {
  current: BreakTotals
  previous: BreakTotals
  /** By deal id, for the current period. */
  byDeal: Record<string, DealNumbers>
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

/** What the items beyond the first were sold for: each item of a group pays the same share. */
function addedRevenue(tiers: readonly DiscountUsageTier[]): number {
  return tiers.reduce(
    (sum, t) =>
      t.items > 1
        ? sum + Math.round(((t.grossPaise - t.amountPaise) * (t.items - 1)) / t.items)
        : sum,
    0,
  )
}

type UseRow = {
  order_id: string
  discount_id: string
  deal_id: string | null
  tiers: DiscountUsageTier[] | null
  amount: unknown
  total: unknown
}

/** The tier uses on real orders of a period. */
async function uses(ctx: StoreContext, from: Date | null, to: Date): Promise<UseRow[]> {
  const start = (from ?? new Date(0)).toISOString()
  const rows = await ctx.tx.execute<UseRow>(sql`
    select u.order_id::text as order_id, u.discount_id::text as discount_id,
      q.id::text as deal_id, u.tiers, u.amount_paise as amount, o.total_paise as total
    from discount_usage u
    join discount d on d.id = u.discount_id and d.managed_by = ${QUANTITY_BREAKS_MANAGER}
    join "order" o on o.id = u.order_id and o.status in ('open', 'completed') and not o.is_test
    left join quantity_break_deal q on q.discount_id = d.id
    where u.store_id = ${ctx.storeId} and u.counted and jsonb_array_length(coalesce(u.tiers, '[]'::jsonb)) > 0
      and o.placed_at >= ${start}::timestamptz and o.placed_at < ${to.toISOString()}::timestamptz`)
  return [...rows]
}

/** Every order of a period, and those holding a product of a deal that was running by then. */
async function orderTotals(ctx: StoreContext, from: Date, to: Date) {
  const [row] = await ctx.tx.execute<{ orders: unknown; total: unknown; eligible: unknown }>(sql`
    with o as (
      select id, total_paise, placed_at from "order"
      where store_id = ${ctx.storeId} and status in ('open', 'completed') and not is_test
        and placed_at >= ${from.toISOString()}::timestamptz and placed_at < ${to.toISOString()}::timestamptz
    ), deals as (
      select d.applies_to, d.applies_to_ids, d.ends_at, coalesce(d.starts_at, q.created_at) as since
      from quantity_break_deal q join discount d on d.id = q.discount_id
      where d.status = 'active'
    )
    select count(*) as orders, coalesce(sum(o.total_paise), 0) as total,
      count(*) filter (where exists (
        select 1 from order_line l join variant v on v.id = l.variant_id
        join deals on o.placed_at >= deals.since and (deals.ends_at is null or o.placed_at < deals.ends_at)
          and (deals.applies_to = 'all'
            or (deals.applies_to = 'products' and deals.applies_to_ids ? v.product_id::text)
            or (deals.applies_to = 'collections' and exists (
              select 1 from collection_product cp
              where cp.product_id = v.product_id and deals.applies_to_ids ? cp.collection_id::text)))
        where l.order_id = o.id and not l.gift_card
      )) as eligible
    from o`)
  return { orders: n(row?.orders), total: n(row?.total), eligible: n(row?.eligible) }
}

function perDeal(rows: readonly UseRow[]): Record<string, DealNumbers> {
  const out: Record<string, DealNumbers> = {}
  for (const r of rows) {
    if (!r.deal_id) continue
    const d = out[r.deal_id] ?? { orders: 0, addedPaise: 0, savedPaise: 0 }
    out[r.deal_id] = {
      orders: d.orders + 1,
      addedPaise: d.addedPaise + addedRevenue(r.tiers ?? []),
      savedPaise: d.savedPaise + n(r.amount),
    }
  }
  return out
}

async function totals(ctx: StoreContext, from: Date, to: Date, rows: UseRow[]) {
  const all = await orderTotals(ctx, from, to)
  // An order with two deals is one order.
  const paid = new Map(rows.map((r) => [r.order_id, n(r.total)]))
  const withTier = [...paid.values()].reduce((a, b) => a + b, 0)
  const without = all.orders - paid.size
  const average = (sum: number, count: number) => (count > 0 ? Math.round(sum / count) : null)
  // A deal ended or paused since keeps its orders but no longer says which orders it could have had.
  const eligible = Math.max(all.eligible, paid.size)
  return {
    orders: all.orders,
    tierOrders: paid.size,
    addedPaise: rows.reduce((sum, r) => sum + addedRevenue(r.tiers ?? []), 0),
    savedPaise: rows.reduce((sum, r) => sum + n(r.amount), 0),
    averageWithPaise: average(withTier, paid.size),
    averageWithoutPaise: average(all.total - withTier, without),
    eligibleOrders: eligible,
    takeRate: eligible > 0 ? paid.size / eligible : null,
  } satisfies BreakTotals
}

/** The last `days` days against the same number before them. */
export async function quantityBreakStats(
  ctx: StoreContext,
  days = 30,
  now = new Date(),
): Promise<QuantityBreakStats> {
  const back = (d: number) => new Date(now.getTime() - d * 86_400_000)
  const current = await uses(ctx, back(days), now)
  const previous = await uses(ctx, back(days * 2), back(days))
  return {
    current: await totals(ctx, back(days), now, current),
    previous: await totals(ctx, back(days * 2), back(days), previous),
    byDeal: perDeal(current),
  }
}

/** One deal's numbers since it began. */
export async function dealNumbers(ctx: StoreContext, dealId: string): Promise<DealNumbers> {
  const all = perDeal(await uses(ctx, null, new Date()))
  return all[dealId] ?? { orders: 0, addedPaise: 0, savedPaise: 0 }
}
