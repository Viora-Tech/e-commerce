/**
 * The AI assistant's store tools: READ-ONLY lookups the model may call (sales, top products,
 * orders to ship, abandoned checkouts; stock is in `stock-tools.ts`, rates in `rate-tools.ts`). Each one opens its own
 * `withStore` transaction for the store in the engine's runtime (never a store id from the
 * model), reads aggregates only, and returns `facts`: labelled, already-formatted values the
 * model copies into its answer and the admin shows as sources. No customer names, emails,
 * phones or addresses ever leave here.
 */
import { type AiRuntime, type AiToolSet, defineAiTool, guardData } from '@commerce/ai'
import {
  abandonedStats,
  countsAsOrder,
  newMoney,
  notTestOrder,
  UNPAID_PAYMENT_STATUSES,
} from '@commerce/core'
import { dayKey, formatInZone } from '@commerce/dates'
import {
  type Db,
  marketingSession,
  order,
  orderLine,
  product,
  refund,
  type StoreTx,
  variant,
  withStore,
} from '@commerce/db'
import { type Currency, formatMoney } from '@commerce/money'
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql, sum } from 'drizzle-orm'
import { z } from 'zod'
import { NET_UNITS } from '../analytics-query-sql'
import { viewFilter } from '../order-views'
import {
  CANCELLED,
  NET_SALES,
  ORDER_COUNT,
  PLACED_ORDER,
  SALES_ORDER,
  TOTAL_SALES,
} from '../sales-definition'
import {
  type AnswerTable,
  answerTable,
  DAILY_MAX_DAYS,
  daysFrom,
  fillSeries,
  monthsFrom,
  salesSeriesQuery,
  topProductsQuery,
  windowDays,
} from './answer-table'
import { changeText, num, rateText } from './answer-words'
import type { Taint } from './assistant/taint'
import type { StoreFacts } from './guard'
import { periodInput, resolvePeriod } from './periods'

export type Fact = { label: string; value: string }
/** `table`: the rows behind the facts, for the admin only (taken off before the model reads it). */
export type ToolOutput = { facts: Fact[]; table?: AnswerTable }

/** The custom query runs in India time; a store elsewhere gets a snapshot instead. */
const QUERY_TIME_ZONE = 'Asia/Kolkata'

export const DAY_MS = 86_400_000
/** Sales answers leave out drafts and test-mode orders (gateway test keys, no real money). */
const live = SALES_ORDER

export type ToolEnv = { db: Db; store: StoreFacts; now: () => Date; taint?: Taint | undefined }

/** A product title (merchant text) made safe for the model; flags the turn if it tries to instruct. */
export function safeTitle(env: ToolEnv, title: string): string {
  const guarded = guardData(title, 120)
  if (guarded.flagged && env.taint) env.taint.flagged = true
  return guarded.text
}

/** Whole units of the store's currency: an answer reads "₹2,37,948", not "₹2,37,948.21". */
export function money(env: ToolEnv, minor: number): string {
  return formatMoney(minor, env.store.currency as Currency, { whole: true })
}

export function day(env: ToolEnv, at: Date): string {
  return formatInZone(at, { day: 'numeric', month: 'short' }, { timeZone: env.store.timezone })
}

export function read<T>(
  env: ToolEnv,
  runtime: AiRuntime,
  fn: (tx: StoreTx) => Promise<T>,
): Promise<T> {
  return withStore(env.db, runtime.storeId, fn)
}

/**
 * One window's sales by the shared rule (`sales-definition.ts`): sales and net sales over orders
 * not cancelled, the same numbers Home and the analytics query show. Cancelled orders and
 * refunds come back as their own numbers (never taken off sales), so the assistant can say why
 * sales moved instead of "the tool does not say" (audit #189).
 */
async function salesWindow(tx: StoreTx, from: Date, to: Date) {
  const inWindow = and(gte(order.placedAt, from), lt(order.placedAt, to))
  const [kept] = await tx
    .select({
      orders: ORDER_COUNT,
      sales: TOTAL_SALES.mapWith(Number),
      net: NET_SALES.mapWith(Number),
      discounts: sql<number>`coalesce(sum(${newMoney(order.discountPaise)}), 0)::bigint`.mapWith(
        Number,
      ),
      tracked: sql<number>`(count(*) filter (where (${order.attribution}->>'channel') is not null and ${countsAsOrder}))::int`,
    })
    .from(order)
    .where(and(live, inWindow))
  const [cancelled] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      value: TOTAL_SALES.mapWith(Number),
    })
    .from(order)
    .where(and(PLACED_ORDER, CANCELLED, inWindow))
  // Money sent back in the window on real orders (cancelled ones too: it left the store).
  const [refunded] = await tx
    .select({
      total: sql<number>`coalesce(sum(${refund.amountPaise}), 0)::bigint`.mapWith(Number),
    })
    .from(refund)
    .innerJoin(order, eq(order.id, refund.orderId))
    .where(
      and(
        inArray(refund.status, ['processed', 'manual']),
        gte(refund.createdAt, from),
        lt(refund.createdAt, to),
        PLACED_ORDER,
      ),
    )
  const [visits] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(marketingSession)
    .where(and(gte(marketingSession.startedAt, from), lt(marketingSession.startedAt, to)))
  return {
    orders: kept?.orders ?? 0,
    sales: kept?.sales ?? 0,
    net: kept?.net ?? 0,
    discounts: kept?.discounts ?? 0,
    cancelled: cancelled?.n ?? 0,
    cancelledValue: cancelled?.value ?? 0,
    refunds: refunded?.total ?? 0,
    sessions: visits?.n ?? 0,
    tracked: kept?.tracked ?? 0,
  }
}

type SalesWindow = Awaited<ReturnType<typeof salesWindow>>

/**
 * Sales per day (per month past two months) for `salesSummary`'s table and line: what shoppers
 * paid on orders not cancelled, and how many, with empty days at zero.
 */
async function salesSeries(
  tx: StoreTx,
  env: ToolEnv,
  from: Date,
  to: Date,
): Promise<AnswerTable | undefined> {
  const range = windowDays(from, to, env.store.timezone)
  const days = daysFrom(range.from, range.to)
  if (days.length < 2) return undefined
  const by = days.length > DAILY_MAX_DAYS ? 'month' : 'day'
  const bucket = sql<string>`to_char(${order.placedAt} at time zone ${env.store.timezone}, ${by === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM'})`
  const found = await tx
    .select({
      bucket,
      totalSales: TOTAL_SALES.mapWith(Number),
      orders: ORDER_COUNT,
    })
    .from(order)
    .where(and(live, gte(order.placedAt, from), lt(order.placedAt, to)))
    // By position: the bucket's time zone is a bound parameter, so naming it twice would not match.
    .groupBy(sql`1`)
  return answerTable({
    columns: [
      { id: by, kind: by === 'day' ? 'date' : 'month' },
      { id: 'totalSales', kind: 'money' },
      { id: 'orders', kind: 'count' },
    ],
    rows: fillSeries(
      by,
      by === 'day' ? days : monthsFrom(range.from, range.to),
      found.map((f) => ({
        bucket: f.bucket,
        values: { totalSales: f.totalSales, orders: f.orders },
      })),
      ['totalSales', 'orders'],
    ),
    chart: { kind: 'line', x: by, y: 'totalSales' },
    query: env.store.timezone === QUERY_TIME_ZONE ? salesSeriesQuery(range, by) : null,
    range,
  })
}

/** Orders from tracked visits per visit; sessions are only counted on this storefront. */
const conversionText = (w: SalesWindow) =>
  w.sessions > 0
    ? `${(Math.min(w.tracked / w.sessions, 1) * 100).toFixed(1)}%`
    : 'no visits tracked'

/** The store's read-only AI tools, bound to its database and formatting. */
export function storeTools(env: ToolEnv): AiToolSet {
  const rupees = (n: number) => money(env, n)
  return {
    salesSummary: defineAiTool({
      description:
        'Sales for a period, compared like for like (a period still running is compared with the same days of the one before, up to the same time): sales (what shoppers paid on orders not cancelled, the number Home shows), the change in words, net sales (after discounts, before shipping and GST), orders, average order value, cancelled orders, refunds, discounts, store visits and conversion. Pick the period the merchant asked for ("this month" is period this_month, not 30 days). Copy the change and the compared-with dates as given; never work out a difference yourself.',
      input: z.object(periodInput(7)),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const p = resolvePeriod(input, env.now(), env.store.timezone)
          const cur = await salesWindow(tx, p.from, p.to)
          const prev = await salesWindow(tx, p.prevFrom, p.prevTo)
          const table = await salesSeries(tx, env, p.from, p.to)
          const avg = (w: SalesWindow) => (w.orders ? Math.round(w.sales / w.orders) : 0)
          return {
            facts: [
              { label: 'Period', value: p.label },
              { label: 'Compared with', value: p.prevLabel },
              {
                label: 'Sales (what shoppers paid, cancelled orders left out)',
                value: `${rupees(cur.sales)} (before: ${rupees(prev.sales)})`,
              },
              { label: 'Change in sales', value: changeText(cur.sales, prev.sales, rupees) },
              {
                label: 'Orders (not cancelled)',
                value: `${num(cur.orders)} (before: ${num(prev.orders)}), ${changeText(cur.orders, prev.orders, num)}`,
              },
              {
                label: 'Average order value (sales ÷ orders)',
                value: cur.orders
                  ? `${rupees(avg(cur))} (before: ${prev.orders ? rupees(avg(prev)) : 'no orders'})`
                  : 'no orders',
              },
              {
                label: 'Net sales (after discounts, before shipping and GST)',
                value: `${rupees(cur.net)} (before: ${rupees(prev.net)})`,
              },
              {
                label: 'Cancelled orders (not in sales)',
                value: `${num(cur.cancelled)} worth ${rupees(cur.cancelledValue)} (before: ${num(prev.cancelled)} worth ${rupees(prev.cancelledValue)})`,
              },
              {
                label: 'Refunds sent (not taken off sales)',
                value: `${rupees(cur.refunds)} (before: ${rupees(prev.refunds)})`,
              },
              {
                label: 'Discounts given',
                value: `${rupees(cur.discounts)} (before: ${rupees(prev.discounts)})`,
              },
              {
                label: 'Store visits',
                value: `${num(cur.sessions)} (before: ${num(prev.sessions)})`,
              },
              {
                label: 'Conversion (orders from tracked visits)',
                value: `${conversionText(cur)} (before: ${conversionText(prev)})`,
              },
            ],
            ...(table ? { table } : {}),
          }
        }),
    }),

    topProducts: defineAiTool({
      description:
        'Best-selling products by units sold (ordered minus returned) in a period ("this month" is period this_month), with sales. For one product or variant, a collection, all time or any other range, use analyticsQuery.',
      input: z.object({
        ...periodInput(30),
        limit: z.number().int().min(1).max(10).default(5),
      }),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const p = resolvePeriod(input, env.now(), env.store.timezone)
          // A line whose product was deleted keeps its own title (left joins, not inner).
          const title = sql<string>`coalesce(${product.title}, ${orderLine.title}, '')`
          const revenue = newMoney(sql`(${orderLine.quantity} * ${orderLine.unitPricePaise})`)
          const rows = await tx
            .select({
              title,
              units: sum(NET_UNITS).mapWith(Number),
              revenue: sum(revenue).mapWith(Number),
            })
            .from(orderLine)
            .innerJoin(order, eq(order.id, orderLine.orderId))
            .leftJoin(variant, eq(variant.id, orderLine.variantId))
            .leftJoin(product, eq(product.id, variant.productId))
            .where(and(live, countsAsOrder, gte(order.placedAt, p.from), lt(order.placedAt, p.to)))
            .groupBy(product.id, title)
            // Ties by sales, then by name: the same order every time (audit, 5 Dec).
            .orderBy(desc(sum(NET_UNITS)), desc(sum(revenue)), asc(title))
            .limit(input.limit)
          if (!rows.length)
            return {
              facts: [{ label: `Sold in ${p.label}`, value: 'nothing yet' }],
            }
          const range = windowDays(p.from, p.to, env.store.timezone)
          const titles = rows.map((r) => safeTitle(env, r.title))
          return {
            facts: [
              { label: 'Period', value: p.label },
              ...rows.map((r, i) => ({
                label: `${i + 1}. ${titles[i]}`,
                value: `${num(r.units)} sold, ${rupees(r.revenue)}`,
              })),
            ],
            table: answerTable({
              columns: [
                { id: 'product', kind: 'text' },
                { id: 'units', kind: 'count' },
                { id: 'grossSales', kind: 'money' },
              ],
              rows: rows.map((r, i) => ({
                values: { product: titles[i] ?? '', units: r.units, grossSales: r.revenue },
              })),
              chart: { kind: 'bar', x: 'product', y: 'units' },
              query:
                env.store.timezone === QUERY_TIME_ZONE
                  ? topProductsQuery(range, input.limit)
                  : null,
              range,
            }),
          }
        }),
    }),

    pendingOrders: defineAiTool({
      description:
        'Orders waiting to ship: the Orders page "Unfulfilled" tab (open, not packed yet), test orders left out. olderThanDays 0 (default) means all of them; a number keeps only orders placed more than that many days ago. Says how many are paid, cash on delivery and still unpaid, the oldest, and how many unpaid checkouts wait as drafts.',
      input: z.object({ olderThanDays: z.number().int().min(0).max(30).default(0) }),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const now = env.now()
          const cutoff = new Date(now.getTime() - input.olderThanDays * DAY_MS)
          const where = and(viewFilter('unfulfilled'), notTestOrder, lt(order.placedAt, cutoff))
          const unpaid = inArray(order.paymentStatus, [...UNPAID_PAYMENT_STATUSES])
          const [totals] = await tx
            .select({
              n: sql<number>`count(*)::int`,
              value: TOTAL_SALES.mapWith(Number),
              paid: sql<number>`(count(*) filter (where not ${unpaid}))::int`,
              cod: sql<number>`(count(*) filter (where ${unpaid} and ${order.paymentMethod} = 'cod'))::int`,
            })
            .from(order)
            .where(where)
          const rows = await tx
            .select({
              number: order.number,
              placedAt: order.placedAt,
              totalPaise: order.totalPaise,
              paymentStatus: order.paymentStatus,
            })
            .from(order)
            .where(where)
            .orderBy(asc(order.placedAt))
            .limit(200)
          const label =
            input.olderThanDays === 0
              ? 'Orders waiting to ship'
              : `Waiting to ship for over ${input.olderThanDays} days`
          // Shoppers' unpaid checkouts kept as drafts (#D57) until paid: not orders yet.
          const open = and(eq(order.draftSource, 'checkout'), isNull(order.draftExpiredAt))
          const [drafted] = await tx
            .select({ n: count() })
            .from(order)
            .where(and(eq(order.status, 'draft'), open))
          const unpaidCheckouts = {
            label: 'Unpaid checkouts kept as drafts (not orders yet)',
            value: `${drafted?.n ?? 0}`,
          }
          const total = totals?.n ?? 0
          if (!total || !rows.length) return { facts: [{ label, value: 'none' }, unpaidCheckouts] }
          const paid = totals?.paid ?? 0
          const cod = totals?.cod ?? 0
          const oldest = rows[0] as (typeof rows)[number]
          return {
            table: answerTable({
              columns: [
                { id: 'order', kind: 'text' },
                { id: 'placed', kind: 'date' },
                { id: 'amount', kind: 'money' },
                { id: 'paymentStatus', kind: 'label' },
              ],
              rows: rows.map((r) => ({
                key: String(r.number),
                values: {
                  order: `#${r.number}`,
                  placed: dayKey(r.placedAt, env.store.timezone),
                  amount: r.totalPaise,
                  paymentStatus: r.paymentStatus,
                },
              })),
            }),
            facts: [
              {
                label: `${label} (same as the Orders page Unfulfilled tab)`,
                value: `${num(total)} orders, ${rupees(totals?.value ?? 0)}`,
              },
              { label: 'Paid (partly refunded counts as paid)', value: num(paid) },
              { label: 'Cash on delivery (collected at the door)', value: num(cod) },
              { label: 'Other payment still due', value: num(total - paid - cod) },
              unpaidCheckouts,
              {
                label: 'Oldest',
                value: `#${oldest.number}, placed ${day(env, oldest.placedAt)} (${Math.floor((now.getTime() - oldest.placedAt.getTime()) / DAY_MS)} days ago)`,
              },
              ...rows.slice(1, 6).map((r) => ({
                label: `#${r.number}`,
                value: `placed ${day(env, r.placedAt)}, ${rupees(r.totalPaise)}`,
              })),
            ],
          }
        }),
    }),

    abandonedCheckouts: defineAiTool({
      description:
        'Abandoned checkouts in a period ("this week" is period this_week): carts that left contact details but did not order, the value left in them, and how many were recovered.',
      input: z.object(periodInput(7)),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const p = resolvePeriod(input, env.now(), env.store.timezone)
          const stats = await abandonedStats(
            { storeId: runtime.storeId, tx },
            { since: p.from, until: p.to, now: env.now() },
          )
          return {
            facts: [
              { label: 'Period', value: p.label },
              { label: 'Abandoned checkouts', value: num(stats.carts) },
              { label: 'Value left in carts (not recovered)', value: rupees(stats.valuePaise) },
              { label: 'Recovered', value: rateText(stats.recovered, stats.carts, 'carts') },
            ],
          }
        }),
    }),
  }
}
