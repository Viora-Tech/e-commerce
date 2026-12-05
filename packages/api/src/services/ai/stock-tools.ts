/**
 * The AI assistant's stock tools (Ask AI audit, 5 Dec: "what is not selling", "unsold stock"
 * and "low on stock" got 1,275 rows of drafts and sold-out variants). READ-ONLY, aggregates
 * only. Every tool counts products a shopper can buy: tracked variants not archived, of active
 * products (drafts and archived products left out), and splits low, out of stock and oversold
 * instead of mixing them. Stock value is at cost price where the variant has one, and the facts
 * say how many have none.
 */
import { type AiToolSet, defineAiTool } from '@commerce/ai'
import { notSystemTest, storeLowStockThreshold } from '@commerce/core'
import { order, orderLine, product, sellableStock, variant } from '@commerce/db'
import { and, asc, desc, eq, gt, isNull, lt, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { SALES_ORDER } from '../sales-definition'
import { answerTable } from './answer-table'
import { num } from './answer-words'
import {
  DAY_MS,
  day,
  type Fact,
  money,
  read,
  safeTitle,
  type ToolEnv,
  type ToolOutput,
} from './store-tools'

const available = sql<number>`(${sellableStock.onHand} - ${sellableStock.reserved})`

/** Variants a shopper can buy: tracked, not archived, of an active (not draft) product. */
export const SELLABLE_VARIANT = and(
  eq(variant.trackInventory, true),
  isNull(variant.archivedAt),
  eq(product.status, 'active'),
  notSystemTest,
)

const STOCK_KINDS = ['low', 'out', 'oversold'] as const
type StockKind = (typeof STOCK_KINDS)[number]

/** Which variants a kind keeps, at the store's low-stock level `t`. */
function kindWhere(kind: StockKind, t: number) {
  if (kind === 'low') return and(gt(available, 0), lte(available, t))
  if (kind === 'out') return eq(available, 0)
  return lt(available, 0)
}

/** How a variant's stock reads in an answer. */
export function stockWords(units: number): string {
  if (units < 0) return `oversold by ${num(-units)} (owed to buyers)`
  if (units === 0) return 'out of stock'
  return `${num(units)} left`
}

const variantName = (env: ToolEnv, title: string, variantTitle: string | null) => {
  const t = safeTitle(env, title)
  return variantTitle && variantTitle !== 'Default' ? `${t} (${safeTitle(env, variantTitle)})` : t
}

export function stockTools(env: ToolEnv): AiToolSet {
  const rupees = (n: number) => money(env, n)
  return {
    stockSummary: defineAiTool({
      description:
        'Stock overview of products for sale (drafts and archived left out): how many variants and products are in stock, low (at or under the store\'s low-stock level), out of stock and oversold; units in stock and their value at cost price, and how many have no cost price. Use for "how much stock do I have", "stock value", "what needs restocking".',
      input: z.object({}),
      risk: 'read',
      run: (_input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const t = await storeLowStockThreshold(tx, runtime.storeId)
          const low = sql`${available} > 0 and ${available} <= ${t}`
          const [s] = await tx
            .select({
              variants: sql<number>`count(*)::int`,
              inStock: sql<number>`(count(*) filter (where ${available} > ${t}))::int`,
              low: sql<number>`(count(*) filter (where ${low}))::int`,
              out: sql<number>`(count(*) filter (where ${available} = 0))::int`,
              oversold: sql<number>`(count(*) filter (where ${available} < 0))::int`,
              restockProducts: sql<number>`(count(distinct ${product.id}) filter (where ${available} <= ${t}))::int`,
              products: sql<number>`count(distinct ${product.id})::int`,
              units: sql<number>`coalesce(sum(greatest(${available}, 0)), 0)::bigint`.mapWith(
                Number,
              ),
              value:
                sql<number>`coalesce(sum(greatest(${available}, 0)::bigint * ${variant.costPaise}), 0)::bigint`.mapWith(
                  Number,
                ),
              noCost: sql<number>`(count(*) filter (where ${available} > 0 and ${variant.costPaise} is null))::int`,
            })
            .from(sellableStock)
            .innerJoin(variant, eq(variant.id, sellableStock.variantId))
            .innerJoin(product, eq(product.id, variant.productId))
            .where(SELLABLE_VARIANT)
          const v = s ?? {
            variants: 0,
            inStock: 0,
            low: 0,
            out: 0,
            oversold: 0,
            restockProducts: 0,
            products: 0,
            units: 0,
            value: 0,
            noCost: 0,
          }
          const facts: Fact[] = [
            {
              label: 'Counted',
              value: `${num(v.products)} products for sale (${num(v.variants)} variants); drafts and archived left out`,
            },
            { label: 'Units in stock', value: num(v.units) },
            {
              label: 'Stock value at cost price',
              value: v.noCost
                ? `${rupees(v.value)} (${num(v.noCost)} variants in stock have no cost price, so this leaves them out)`
                : rupees(v.value),
            },
            { label: `In stock (more than ${t} left)`, value: `${num(v.inStock)} variants` },
            { label: `Low (1 to ${t} left)`, value: `${num(v.low)} variants` },
            { label: 'Out of stock (0 left)', value: `${num(v.out)} variants` },
            { label: 'Oversold (sold more than in stock)', value: `${num(v.oversold)} variants` },
            {
              label: 'Products to restock (low or out of stock)',
              value: num(v.restockProducts),
            },
          ]
          return { facts }
        }),
    }),

    lowStock: defineAiTool({
      description:
        "Variants of products for sale (drafts and archived left out) that are low (kind low: 1 to the store's low-stock level left, the default), out of stock (kind out: 0 left) or oversold (kind oversold: sold more than in stock), lowest first, with how many of each kind there are.",
      input: z.object({
        kind: z.enum(STOCK_KINDS).default('low'),
        threshold: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Low means this many or fewer; leave out to use the store's own level."),
        limit: z.number().int().min(1).max(20).default(10),
      }),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const t = input.threshold ?? (await storeLowStockThreshold(tx, runtime.storeId))
          const base = () =>
            tx
              .select({
                title: product.title,
                variantTitle: variant.title,
                available: sql<number>`${available}`.mapWith(Number),
              })
              .from(sellableStock)
              .innerJoin(variant, eq(variant.id, sellableStock.variantId))
              .innerJoin(product, eq(product.id, variant.productId))
          const rows = await base()
            .where(and(SELLABLE_VARIANT, kindWhere(input.kind, t)))
            .orderBy(asc(available), asc(product.title))
            .limit(input.limit)
          const [c] = await tx
            .select({
              low: sql<number>`(count(*) filter (where ${available} > 0 and ${available} <= ${t}))::int`,
              out: sql<number>`(count(*) filter (where ${available} = 0))::int`,
              oversold: sql<number>`(count(*) filter (where ${available} < 0))::int`,
            })
            .from(sellableStock)
            .innerJoin(variant, eq(variant.id, sellableStock.variantId))
            .innerJoin(product, eq(product.id, variant.productId))
            .where(SELLABLE_VARIANT)
          const named = rows.map((r) => ({
            name: variantName(env, r.title, r.variantTitle),
            available: r.available,
          }))
          const shown = { low: 'Low', out: 'Out of stock', oversold: 'Oversold' }[input.kind]
          return {
            ...(named.length
              ? {
                  table: answerTable({
                    columns: [
                      { id: 'product', kind: 'text' },
                      { id: 'available', kind: 'count' },
                    ],
                    rows: named.map((r) => ({
                      values: { product: r.name, available: r.available },
                    })),
                  }),
                }
              : {}),
            facts: [
              { label: `Low (1 to ${t} left)`, value: `${num(c?.low ?? 0)} variants` },
              { label: 'Out of stock', value: `${num(c?.out ?? 0)} variants` },
              { label: 'Oversold', value: `${num(c?.oversold ?? 0)} variants` },
              { label: 'Listed below', value: `${shown}, lowest first` },
              ...named.map((r) => ({ label: r.name, value: stockWords(r.available) })),
            ],
          }
        }),
    }),

    slowMovers: defineAiTool({
      description:
        'Products for sale that have stock but sold nothing in the last N days (default 60): how many, the units and stock value at cost tied up in them, and the biggest ones with when each last sold. Products added in those N days are left out (too new to judge). Use for "what is not selling", "dead stock", "unsold stock".',
      input: z.object({
        days: z.number().int().min(7).max(365).default(60),
        limit: z.number().int().min(1).max(20).default(10),
      }),
      risk: 'read',
      run: (input, runtime) =>
        read(env, runtime, async (tx): Promise<ToolOutput> => {
          const now = env.now()
          const since = new Date(now.getTime() - input.days * DAY_MS)
          const soldSince = sql`exists (select 1 from ${orderLine}
            join ${variant} sv on sv.id = ${orderLine.variantId}
            join ${order} on ${order.id} = ${orderLine.orderId}
            where sv.product_id = ${product.id} and ${SALES_ORDER} and ${order.placedAt} >= ${since.toISOString()}::timestamptz)`
          const lastSold = sql<string | null>`(select max(${order.placedAt}) from ${orderLine}
            join ${variant} sv on sv.id = ${orderLine.variantId}
            join ${order} on ${order.id} = ${orderLine.orderId}
            where sv.product_id = ${product.id} and ${SALES_ORDER})`
          const units = sql<number>`sum(greatest(${available}, 0))::int`
          const value = sql<number>`coalesce(sum(greatest(${available}, 0)::bigint * ${variant.costPaise}), 0)::bigint`
          const rows = await tx
            .select({
              title: product.title,
              units: units.mapWith(Number),
              value: value.mapWith(Number),
              noCost: sql<boolean>`bool_or(${available} > 0 and ${variant.costPaise} is null)`,
              lastSold,
            })
            .from(sellableStock)
            .innerJoin(variant, eq(variant.id, sellableStock.variantId))
            .innerJoin(product, eq(product.id, variant.productId))
            .where(and(SELLABLE_VARIANT, lt(product.createdAt, since), sql`not ${soldSince}`))
            .groupBy(product.id, product.title)
            .having(sql`sum(greatest(${available}, 0)) > 0`)
            .orderBy(desc(value), desc(units), asc(product.title))
          if (!rows.length) {
            return {
              facts: [
                {
                  label: `Products with stock and no sale in the last ${input.days} days`,
                  value: 'none',
                },
              ],
            }
          }
          const totalUnits = rows.reduce((n, r) => n + r.units, 0)
          const totalValue = rows.reduce((n, r) => n + r.value, 0)
          const noCost = rows.filter((r) => r.noCost).length
          const top = rows.slice(0, input.limit).map((r) => ({
            ...r,
            title: safeTitle(env, r.title),
            sold: r.lastSold ? `last sold ${day(env, new Date(r.lastSold))}` : 'never sold',
          }))
          return {
            table: answerTable({
              columns: [
                { id: 'product', kind: 'text' },
                { id: 'units', kind: 'count' },
                { id: 'stockValue', kind: 'money' },
                { id: 'lastSold', kind: 'text' },
              ],
              rows: top.map((r) => ({
                values: { product: r.title, units: r.units, stockValue: r.value, lastSold: r.sold },
              })),
            }),
            facts: [
              {
                label: `Products with stock and no sale in the last ${input.days} days`,
                value: `${num(rows.length)} products, ${num(totalUnits)} units`,
              },
              {
                label: 'Stock value at cost price',
                value: noCost
                  ? `${rupees(totalValue)} (${num(noCost)} of these products have no cost price, so this leaves them out)`
                  : rupees(totalValue),
              },
              ...top.map((r) => ({
                label: r.title,
                value: `${num(r.units)} in stock${r.noCost ? '' : `, ${rupees(r.value)} at cost`}, ${r.sold}`,
              })),
            ],
          }
        }),
    }),
  }
}
