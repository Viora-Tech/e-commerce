/** SOURCE OF TRUTH: Year recap facts — WHAT: loads one customer's facts for the year (orders, items, brands, hours, first order, rank, points, store-wide numbers) and the store's year totals, cached for a few minutes / WHY: the recap is computed on demand when a link opens; no AI, no stored copy of anyone's numbers */

import { dayStart } from '@commerce/dates'
import { customer, type StoreTx, store, yearRecapSend } from '@commerce/db'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { ledgerPoints } from '../loyalty/balance'
import { loyaltyState } from '../loyalty/state'
import { productCoverImages } from '../notifications/email-images'
import type { RecapFacts, RecapLineFact, RecapOrderFact } from './story'

/** How long the store's year totals and a customer's facts are reused. */
const CACHE_MS = 10 * 60_000
const CACHE_MAX = 500

type Cached<T> = { at: number; value: T }
const cache = new Map<string, Cached<unknown>>()

async function remember<T>(key: string, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = cache.get(key) as Cached<T> | undefined
  if (hit && now - hit.at < CACHE_MS) return hit.value
  const value = await load()
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: now, value })
  return value
}

/** Tests and a settings save start from fresh numbers. */
export function clearRecapCache(storeId?: string): void {
  if (!storeId) {
    cache.clear()
    return
  }
  for (const key of cache.keys()) if (key.includes(storeId)) cache.delete(key)
}

/** An order that counts: placed, not cancelled, not a test. */
const COUNTS = sql`o.status not in ('draft', 'cancelled') and not o.is_test`

export type YearWindow = { from: Date; to: Date; timeZone: string }

export async function yearWindow(tx: StoreTx, storeId: string, year: number): Promise<YearWindow> {
  const [s] = await tx.select({ tz: store.timezone }).from(store).where(eq(store.id, storeId))
  const timeZone = s?.tz || 'Asia/Kolkata'
  return {
    from: dayStart(`${year}-01-01`, timeZone),
    to: dayStart(`${year + 1}-01-01`, timeZone),
    timeZone,
  }
}

/** The store's year: every customer's orders and items, for ranks, counts and segments. */
export type RecapYearTotals = {
  customers: number
  repeat: number
  first: number
  newCustomers: number
  /** customerId → top percent (1 = the very top). */
  percent: Map<string, number>
  /** customerId → orders in the year. */
  orders: Map<string, number>
}

export function recapYearTotals(ctx: StoreContext, year: number): Promise<RecapYearTotals> {
  return remember(`totals:${ctx.storeId}:${year}`, async () => {
    const w = await yearWindow(ctx.tx, ctx.storeId, year)
    const rows = await ctx.tx.execute<{ customer_id: string; orders: number; items: number }>(sql`
      select o.customer_id, count(*)::int as orders,
        coalesce(sum((select coalesce(sum(l.quantity), 0) from order_line l
          where l.order_id = o.id and not l.gift_card)), 0)::int as items
      from "order" o
      where o.customer_id is not null and ${COUNTS}
        and o.placed_at >= ${w.from.toISOString()}::timestamptz
        and o.placed_at < ${w.to.toISOString()}::timestamptz
      group by o.customer_id`)
    const [fresh] = await ctx.tx.execute<{ n: number }>(sql`
      select count(*)::int as n from (
        select o.customer_id from "order" o
        where o.customer_id is not null and ${COUNTS}
        group by o.customer_id
        having min(o.placed_at) >= ${w.from.toISOString()}::timestamptz
          and min(o.placed_at) < ${w.to.toISOString()}::timestamptz) t`)
    const sorted = [...rows].sort((a, b) => b.orders - a.orders || b.items - a.items)
    const percent = new Map<string, number>()
    const orders = new Map<string, number>()
    // Equal orders and items share a rank (the first position they reach).
    let rank = 0
    sorted.forEach((r, i) => {
      const prev = sorted[i - 1]
      if (!prev || prev.orders !== r.orders || prev.items !== r.items) rank = i + 1
      percent.set(r.customer_id, (rank / sorted.length) * 100)
      orders.set(r.customer_id, r.orders)
    })
    const repeat = rows.filter((r) => r.orders >= 2).length
    return {
      customers: rows.length,
      repeat,
      first: rows.length - repeat,
      newCustomers: fresh?.n ?? 0,
      percent,
      orders,
    }
  })
}

type OrderRow = {
  id: string
  placed_at: string
  discount_paise: number
  delivered_at: string | null
  city: string | null
  items: number
}

type LineRow = {
  order_id: string
  product_id: string | null
  title: string | null
  variant_title: string | null
  vendor: string | null
  quantity: number
}

async function pointsOf(ctx: StoreContext, customerId: string): Promise<number | null> {
  const loyalty = await loyaltyState(ctx.tx, ctx.storeId)
  if (!loyalty.installed) return null
  try {
    return await ledgerPoints(ctx, customerId)
  } catch {
    return null
  }
}

/** One customer's facts for the year; zero orders gives an empty list (no recap). */
export async function recapFacts(
  ctx: StoreContext,
  input: { customerId: string; year: number },
): Promise<RecapFacts & { name: string | null }> {
  const facts = await remember(
    `facts:${ctx.storeId}:${input.customerId}:${input.year}`,
    async () => {
      const { tx } = ctx
      const { customerId, year } = input
      const w = await yearWindow(tx, ctx.storeId, year)
      const from = w.from.toISOString()
      const to = w.to.toISOString()
      const [who] = await tx.execute<{ name: string | null }>(
        sql`select name from customer where id = ${customerId}`,
      )
      const orderRows = await tx.execute<OrderRow>(sql`
      select o.id, o.placed_at, o.discount_paise, o.delivered_at, a.city,
        (select coalesce(sum(l.quantity), 0)::int from order_line l
          where l.order_id = o.id and not l.gift_card) as items
      from "order" o left join address a on a.id = o.shipping_address_id
      where o.customer_id = ${customerId} and ${COUNTS}
        and o.placed_at >= ${from}::timestamptz and o.placed_at < ${to}::timestamptz
      order by o.placed_at`)
      const orders: RecapOrderFact[] = orderRows.map((r) => ({
        placedAt: new Date(r.placed_at),
        items: Number(r.items),
        discountPaise: Number(r.discount_paise),
        deliveredAt: r.delivered_at ? new Date(r.delivered_at) : null,
        city: r.city,
      }))
      const placed = new Map(orderRows.map((r) => [r.id, r]))
      const lineRows = orderRows.length
        ? await tx.execute<LineRow>(sql`
          select l.order_id, v.product_id, coalesce(l.title, p.title) as title, l.variant_title,
            p.vendor, l.quantity
          from order_line l
          join variant v on v.id = l.variant_id
          left join product p on p.id = v.product_id
          where l.order_id in (${sql.join(
            orderRows.map((r) => sql`${r.id}::uuid`),
            sql`, `,
          )}) and not l.gift_card`)
        : []
      const lines: RecapLineFact[] = lineRows.map((l) => {
        const o = placed.get(l.order_id)
        return {
          productId: l.product_id,
          title: l.title ?? '',
          variantTitle: l.variant_title,
          vendor: l.vendor,
          quantity: Number(l.quantity),
          placedAt: new Date(o?.placed_at ?? from),
          deliveredAt: o?.delivered_at ? new Date(o.delivered_at) : null,
        }
      })
      const productIds = [...new Set(lines.map((l) => l.productId).filter((v): v is string => !!v))]
      const images = Object.fromEntries(await productCoverImages(tx, productIds))
      const [first] = await tx.execute<{ at: string | null }>(sql`
      select min(o.placed_at) as at from "order" o where o.customer_id = ${customerId} and ${COUNTS}`)
      const monthRows = await tx.execute<{ m: string }>(sql`
      select distinct to_char(o.placed_at at time zone ${w.timeZone}, 'YYYY-MM') as m
      from "order" o where o.customer_id = ${customerId} and ${COUNTS}
        and o.placed_at < ${to}::timestamptz`)
      const vendorRows = await tx.execute<{ vendor: string }>(sql`
      select distinct p.vendor from "order" o
      join order_line l on l.order_id = o.id
      join variant v on v.id = l.variant_id
      join product p on p.id = v.product_id
      where o.customer_id = ${customerId} and ${COUNTS}
        and o.placed_at < ${from}::timestamptz and p.vendor is not null`)
      const totals = await recapYearTotals(ctx, year)
      const percent = totals.percent.get(customerId) ?? null
      const topVendor = lines.find((l) => l.vendor)?.vendor ?? null
      const city = [...orders].reverse().find((o) => o.city)?.city ?? null
      const [brand] =
        orders.length === 1 && topVendor
          ? await tx.execute<{ n: number }>(sql`
            select count(distinct o.customer_id)::int as n from "order" o
            join order_line l on l.order_id = o.id
            join variant v on v.id = l.variant_id
            join product p on p.id = v.product_id
            where ${COUNTS} and p.vendor = ${topVendor}
              and o.placed_at >= ${from}::timestamptz and o.placed_at < ${to}::timestamptz`)
          : []
      const [town] =
        orders.length === 1 && city
          ? await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from "order" o join address a on a.id = o.shipping_address_id
            where ${COUNTS} and lower(a.city) = lower(${city})
              and o.placed_at >= ${from}::timestamptz and o.placed_at < ${to}::timestamptz`)
          : []
      return {
        year,
        timeZone: w.timeZone,
        name: who?.name ?? null,
        firstName: who?.name?.trim().split(/\s+/)[0] || null,
        orders,
        lines,
        images,
        firstOrderAt: first?.at ? new Date(first.at) : null,
        orderMonths: monthRows.map((r) => r.m),
        vendorsBefore: vendorRows.map((r) => r.vendor),
        topPercent: percent,
        points: orders.length ? await pointsOf(ctx, customerId) : null,
        store: {
          newCustomers: totals.newCustomers,
          sameBrandShoppers: brand?.n ?? null,
          cityOrders: town?.n ?? null,
        },
      }
    },
  )
  // The code is read fresh: it is made when the recap is sent, after a preview was cached.
  const [sent] = await ctx.tx
    .select({ code: yearRecapSend.code })
    .from(yearRecapSend)
    .where(
      and(
        eq(yearRecapSend.customerId, input.customerId),
        eq(yearRecapSend.year, input.year),
        isNotNull(yearRecapSend.code),
      ),
    )
    .limit(1)
  return { ...facts, code: sent?.code ?? null }
}

/** A customer to preview: the one with the most orders (`full`) or a one-order customer (`one`). */
export async function sampleRecapCustomer(
  ctx: StoreContext,
  input: { year: number; kind: 'full' | 'one' },
): Promise<string | null> {
  const totals = await recapYearTotals(ctx, input.year)
  let best: { id: string; orders: number } | null = null
  for (const [id, orders] of totals.orders) {
    if (input.kind === 'one' ? orders !== 1 : orders < 2) continue
    if (!best || orders > best.orders) best = { id, orders }
    if (input.kind === 'one') break
  }
  return best?.id ?? null
}

/** Up to `limit` customers with orders in the year, most orders first, with their names (the preview picker). */
export async function recapTopCustomers(
  ctx: StoreContext,
  input: { year: number; limit: number },
): Promise<{ id: string; name: string | null; orders: number }[]> {
  const totals = await recapYearTotals(ctx, input.year)
  const top = [...totals.orders.entries()].sort((a, b) => b[1] - a[1]).slice(0, input.limit)
  if (top.length === 0) return []
  const rows = await ctx.tx
    .select({ id: customer.id, name: customer.name })
    .from(customer)
    .where(
      inArray(
        customer.id,
        top.map(([id]) => id),
      ),
    )
  const names = new Map(rows.map((r) => [r.id, r.name]))
  return top.map(([id, orders]) => ({ id, name: names.get(id) ?? null, orders }))
}
