/** SOURCE OF TRUTH: the A/B Results tab's chart and tier table — WHAT: revenue per visitor by day for each version (running totals, store's time zone) and which tier the orders from each version reached, plus how many ticked an add-on / WHY: Figma 1429:11163; same visitors and orders as `dealTestResults` (open or completed, never test, placed after the first view) */
import { store } from '@commerce/db'
import { eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { DealArm } from './ab-test'

/** One day of the chart: each version's revenue per visitor so far, in paise. */
export type DealTestDay = { day: string; a: number; b: number }

/** One tier row: share of each version's orders (0 to 1). `quantity` 0: no tier reached. */
export type DealTestTier = { quantity: number; a: number; b: number }

export type DealTestDetail = {
  days: DealTestDay[]
  tiers: DealTestTier[]
  /** Share of each version's orders with a ticked add-on of this deal. */
  addon: { a: number; b: number }
}

type DayRow = { arm: string; day: string; visitors: number; revenue: string | number }

/**
 * Running revenue per visitor by day, from each day's new visitors and revenue. Every day from the
 * first to the last appears, so the chart's line has no gaps.
 */
export function runningPerVisitor(rows: readonly DayRow[]): DealTestDay[] {
  const days = [...new Set(rows.map((r) => r.day))].sort()
  const first = days[0]
  const last = days.at(-1)
  if (!first || !last) return []
  const all: string[] = []
  for (let d = new Date(`${first}T00:00:00Z`); d.toISOString().slice(0, 10) <= last; ) {
    all.push(d.toISOString().slice(0, 10))
    d = new Date(d.getTime() + 86_400_000)
  }
  const sum = { a: { v: 0, r: 0 }, b: { v: 0, r: 0 } }
  return all.map((day) => {
    for (const r of rows) {
      if (r.day !== day || (r.arm !== 'a' && r.arm !== 'b')) continue
      sum[r.arm].v += Number(r.visitors)
      sum[r.arm].r += Number(r.revenue)
    }
    const per = (s: { v: number; r: number }) => (s.v > 0 ? Math.round(s.r / s.v) : 0)
    return { day, a: per(sum.a), b: per(sum.b) }
  })
}

type OrderRow = { arm: string; tier: number; addon: boolean }

/** Each tier's share of a version's orders, highest tier last; an empty version shares 0. */
export function tierShares(rows: readonly OrderRow[]): Pick<DealTestDetail, 'tiers' | 'addon'> {
  const total = (arm: DealArm) => rows.filter((r) => r.arm === arm).length
  const share = (arm: DealArm, test: (r: OrderRow) => boolean) => {
    const n = total(arm)
    return n > 0 ? rows.filter((r) => r.arm === arm && test(r)).length / n : 0
  }
  const tiers = [...new Set(rows.map((r) => Number(r.tier)))].sort((x, y) => x - y)
  return {
    tiers: tiers.map((quantity) => ({
      quantity,
      a: share('a', (r) => Number(r.tier) === quantity),
      b: share('b', (r) => Number(r.tier) === quantity),
    })),
    addon: { a: share('a', (r) => r.addon), b: share('b', (r) => r.addon) },
  }
}

/** The chart and the tier table for one test of one deal. */
export async function dealTestDetail(
  ctx: StoreContext,
  input: { dealId: string; discountId: string; testId: string; until: Date },
): Promise<DealTestDetail> {
  const [s] = await ctx.tx
    .select({ zone: store.timezone })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const zone = s?.zone ?? 'Asia/Kolkata'
  const until = input.until.toISOString()
  const orders = sql`
    select v.arm, v.created_at as seen, o.id, o.placed_at, o.total_paise
    from quantity_break_ab_visit v
    join "order" o
      on o.store_id = v.store_id
      and o.visitor_id = v.visitor_id
      and o.placed_at >= v.created_at
      and o.placed_at <= ${until}::timestamptz
      and o.status in ('open', 'completed')
      and not o.is_test
    where v.store_id = ${ctx.storeId} and v.test_id = ${input.testId}
  `
  const days = await ctx.tx.execute<DayRow>(sql`
    with o as (${orders}),
    seen as (
      select arm, to_char(created_at at time zone ${zone}, 'YYYY-MM-DD') as day,
        count(*)::int as visitors, 0::bigint as revenue
      from quantity_break_ab_visit
      where store_id = ${ctx.storeId} and test_id = ${input.testId}
      group by 1, 2
    ),
    paid as (
      select arm, to_char(placed_at at time zone ${zone}, 'YYYY-MM-DD') as day,
        0 as visitors, sum(total_paise)::bigint as revenue
      from o group by 1, 2
    )
    select * from seen union all select * from paid
  `)
  const picks = await ctx.tx.execute<OrderRow>(sql`
    with o as (${orders})
    select o.arm,
      coalesce((
        select max((t->>'tierQuantity')::int)
        from discount_usage u, jsonb_array_elements(coalesce(u.tiers, '[]'::jsonb)) t
        where u.order_id = o.id and u.discount_id = ${input.discountId}
      ), 0) as tier,
      exists (
        select 1 from order_line l
        where l.order_id = o.id
          and l.deal_extra->>'dealId' = ${input.dealId}
          and l.deal_extra->>'kind' = 'addon'
      ) as addon
    from o
  `)
  return { days: runningPerVisitor(days), ...tierShares(picks) }
}
