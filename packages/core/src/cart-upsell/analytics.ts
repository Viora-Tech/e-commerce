/** SOURCE OF TRUTH: Cart drawer analytics — WHAT: the app's funnel for a period (drawer opens, upsell views, adds, orders with an add), the revenue its adds brought per source (an add matched to the order its cart became, cancelled orders left out; a post-purchase add counted on its own order), the same for a period to compare, by A/B version, a daily series, and the CSV of it / WHY: merchants see what the drawer earns and which version wins, from the events (`events.ts`) and orders, without touching checkout */
import { CART_UPSELL_SOURCES, type CartUpsellSource } from '@commerce/db'
import { sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { DrawerArm } from './ab'

export type FunnelCounts = {
  opens: number
  upsellViews: number
  adds: number
  orders: number
  revenuePaise: number
}

export type CartUpsellPeriod = {
  total: FunnelCounts
  byArm: Record<DrawerArm, FunnelCounts>
  bySource: { source: CartUpsellSource; adds: number; orders: number; revenuePaise: number }[]
  /** Per day; `orders` and `addonRevenuePaise` feed the app home's small trend lines. */
  days: {
    day: string
    opens: number
    adds: number
    revenuePaise: number
    addonRevenuePaise: number
    orders: number
  }[]
}

export type CartUpsellAnalytics = { current: CartUpsellPeriod; previous: CartUpsellPeriod }

const zero = (): FunnelCounts => ({ opens: 0, upsellViews: 0, adds: 0, orders: 0, revenuePaise: 0 })

const n = (v: unknown): number => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

type EventRow = {
  drawer_id: string | null
  arm: string
  kind: string
  source: string | null
  day: string
  c: unknown
  amount: unknown
}
type RevenueRow = {
  drawer_id: string | null
  arm: string
  source: string | null
  day: string
  orders: unknown
  revenue: unknown
  order_ids: unknown
}

/**
 * Fold the grouped rows into the period (pure: no database).
 * `revenue` rows carry the distinct orders per arm and source; the funnel's orders count each
 * order once across sources.
 */
function foldPeriod(events: EventRow[], revenue: RevenueRow[], days: string[]): CartUpsellPeriod {
  const total = zero()
  const byArm: Record<DrawerArm, FunnelCounts> = { a: zero(), b: zero() }
  const src = new Map(
    CART_UPSELL_SOURCES.map((s) => [s, { source: s, adds: 0, orders: 0, revenuePaise: 0 }]),
  )
  const dayMap = new Map(
    days.map((d) => [
      d,
      { day: d, opens: 0, adds: 0, revenuePaise: 0, addonRevenuePaise: 0, orders: 0 },
    ]),
  )
  const ordersDay = new Map<string, Set<string>>()
  for (const e of events) {
    const arm = e.arm === 'b' ? byArm.b : byArm.a
    const c = n(e.c)
    const day = dayMap.get(e.day)
    if (e.kind === 'drawer_open') {
      arm.opens += c
      total.opens += c
      if (day) day.opens += c
    } else if (e.kind === 'upsell_view') {
      arm.upsellViews += c
      total.upsellViews += c
    } else {
      arm.adds += c
      total.adds += c
      if (day) day.adds += c
      const s = e.source ? src.get(e.source as CartUpsellSource) : undefined
      if (s) s.adds += c
    }
  }
  const ordersAll = new Set<string>()
  const ordersArm: Record<DrawerArm, Set<string>> = { a: new Set(), b: new Set() }
  for (const r of revenue) {
    const armKey: DrawerArm = r.arm === 'b' ? 'b' : 'a'
    const paise = n(r.revenue)
    byArm[armKey].revenuePaise += paise
    total.revenuePaise += paise
    const day = dayMap.get(r.day)
    if (day) {
      day.revenuePaise += paise
      if (r.source === 'addon') day.addonRevenuePaise += paise
    }
    const s = r.source ? src.get(r.source as CartUpsellSource) : undefined
    if (s) {
      s.orders += n(r.orders)
      s.revenuePaise += paise
    }
    const ids = Array.isArray(r.order_ids) ? (r.order_ids as string[]) : []
    for (const id of ids) {
      ordersAll.add(id)
      ordersArm[armKey].add(id)
    }
    const seen = ordersDay.get(r.day) ?? new Set<string>()
    for (const id of ids) seen.add(id)
    ordersDay.set(r.day, seen)
  }
  for (const [d, ids] of ordersDay) {
    const row = dayMap.get(d)
    if (row) row.orders = ids.size
  }
  total.orders = ordersAll.size
  byArm.a.orders = ordersArm.a.size
  byArm.b.orders = ordersArm.b.size
  return {
    total,
    byArm,
    bySource: [...src.values()].filter((s) => s.adds > 0 || s.revenuePaise > 0),
    days: [...dayMap.values()],
  }
}

/** Every day from `from` to `to` (inclusive) as `YYYY-MM-DD` in India time. */
function periodDays(from: Date, to: Date): string[] {
  const out: string[] = []
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10)
  const last = ist(to)
  for (let t = from.getTime(), i = 0; i < 400; t += 86_400_000, i++) {
    const d = ist(new Date(t))
    out.push(d)
    if (d >= last) break
  }
  return [...new Set(out)]
}

/** The period's grouped rows, per cart (`drawer_id`), before folding. */
type PeriodRows = { events: EventRow[]; revenue: RevenueRow[]; days: string[] }

async function periodRows(ctx: StoreContext, from: Date, to: Date): Promise<PeriodRows> {
  // Raw `sql` sends parameters as text: a Date makes the postgres driver throw, so pass ISO.
  const start = from.toISOString()
  const end = to.toISOString()
  const day = sql`to_char(e.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`
  const events = await ctx.tx.execute<EventRow>(sql`
    select e.drawer_id::text as drawer_id, e.arm, e.kind, e.source, ${day} as day, count(*) as c,
      sum(e.amount_paise) as amount
    from cart_upsell_event e
    where e.store_id = ${ctx.storeId} and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
    group by 1, 2, 3, 4, 5`)
  // An add counts as revenue once its cart became an order that was not cancelled: the order's
  // line for that variant, up to the units the add put in. Post-purchase adds sit on their order.
  const revenue = await ctx.tx.execute<RevenueRow>(sql`
    with adds as (
      select e.drawer_id, e.arm, e.source, e.cart_id, e.variant_id, sum(e.quantity) as qty,
        min(e.created_at) as at
      from cart_upsell_event e
      where e.store_id = ${ctx.storeId} and e.kind = 'add' and e.cart_id is not null
        and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
      group by 1, 2, 3, 4, 5
    ), matched as (
      select a.drawer_id, a.arm, a.source, o.id as order_id, a.at,
        least(sum(l.quantity), max(a.qty)) * max(l.unit_price_paise) as revenue
      from adds a
      join "order" o on o.cart_id = a.cart_id and o.store_id = ${ctx.storeId}
        and o.status in ('open', 'completed') and not o.is_test
      join order_line l on l.order_id = o.id and l.variant_id = a.variant_id
      group by a.drawer_id, a.arm, a.source, o.id, a.at, a.variant_id
      union all
      select e.drawer_id, e.arm, e.source, e.order_id, e.created_at, e.amount_paise
      from cart_upsell_event e
      join "order" o on o.id = e.order_id and o.status in ('open', 'completed') and not o.is_test
      where e.store_id = ${ctx.storeId} and e.kind = 'post_purchase_add'
        and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz
    )
    select drawer_id::text as drawer_id, arm, source,
      to_char(at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
      count(distinct order_id) as orders, sum(revenue) as revenue,
      array_agg(distinct order_id::text) as order_ids
    from matched group by 1, 2, 3, 4`)
  return {
    events: [...events],
    revenue: [...revenue],
    days: periodDays(from, new Date(to.getTime() - 1)),
  }
}

/** The period folded, for every cart or only the carts given. */
async function period(
  ctx: StoreContext,
  from: Date,
  to: Date,
  cartIds?: readonly string[] | undefined,
): Promise<CartUpsellPeriod> {
  const rows = await periodRows(ctx, from, to)
  const only = cartIds?.length ? new Set(cartIds) : null
  const keep = (r: { drawer_id: string | null }) =>
    !only || (!!r.drawer_id && only.has(r.drawer_id))
  return foldPeriod(rows.events.filter(keep), rows.revenue.filter(keep), rows.days)
}

/** Per cart: drawer opens, orders with an add and added revenue (the carts list's columns). */
export type CartStats = Record<string, { opens: number; orders: number; revenuePaise: number }>

/** Every cart's numbers for a period, by cart id. */
export async function cartUpsellCartStats(
  ctx: StoreContext,
  range: { from: Date; to: Date },
): Promise<CartStats> {
  const rows = await periodRows(ctx, range.from, range.to)
  const ids = new Set(
    [...rows.events, ...rows.revenue].flatMap((r) => (r.drawer_id ? [r.drawer_id] : [])),
  )
  const out: CartStats = {}
  for (const id of ids) {
    const mine = (r: { drawer_id: string | null }) => r.drawer_id === id
    const p = foldPeriod(rows.events.filter(mine), rows.revenue.filter(mine), rows.days)
    out[id] = { opens: p.total.opens, orders: p.total.orders, revenuePaise: p.total.revenuePaise }
  }
  return out
}

/**
 * The period and the one to compare with (the same length just before, unless given), for every
 * cart or only `cartIds` (the analytics' cart and test picker).
 */
export async function cartUpsellAnalytics(
  ctx: StoreContext,
  range: {
    from: Date
    to: Date
    compareFrom?: Date | undefined
    compareTo?: Date | undefined
    cartIds?: readonly string[] | undefined
  },
): Promise<CartUpsellAnalytics> {
  const span = range.to.getTime() - range.from.getTime()
  const compareTo = range.compareTo ?? range.from
  const compareFrom = range.compareFrom ?? new Date(compareTo.getTime() - span)
  return {
    current: await period(ctx, range.from, range.to, range.cartIds),
    previous: await period(ctx, compareFrom, compareTo, range.cartIds),
  }
}

const csvCell = (v: string | number): string => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The period's days as CSV (rupees with two decimals), for the Export button. */
export function cartUpsellCsv(p: CartUpsellPeriod): string {
  const rows: (string | number)[][] = [['Date', 'Drawer opens', 'Adds', 'Added revenue (INR)']]
  for (const d of p.days) rows.push([d.day, d.opens, d.adds, (d.revenuePaise / 100).toFixed(2)])
  rows.push([])
  rows.push(['Source', 'Adds', 'Orders', 'Added revenue (INR)'])
  for (const s of p.bySource) {
    rows.push([s.source, s.adds, s.orders, (s.revenuePaise / 100).toFixed(2)])
  }
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`
}
