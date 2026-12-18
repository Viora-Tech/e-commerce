/** SOURCE OF TRUTH: what AI is told when it picks cart suggestions — WHAT: the store's own products it may choose from (active, priced, not on the Never suggest list), a product's page, and the pairs past orders hold / WHY: the run and the credit estimate read the same facts, and the rules about discontinued products live in one place. Server only, no AI SDK */
import { descriptionText } from '@commerce/ai/client'
import {
  collection,
  collectionProduct,
  order,
  orderLine,
  product,
  type StoreTx,
  sellableStock,
  variant,
  variantComponent,
} from '@commerce/db'
import {
  and,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  min,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { neverSuggestIds } from './suggestion-never'

/** Products a run picks for: on sale, and not a gift card or the checkout test's fixture. */
export const suggestible = and(
  eq(product.status, 'active'),
  eq(product.isGiftCard, false),
  eq(product.isSystemTest, false),
)

/** Most products sent as candidates; a bigger shop sends a spread of every kind it sells. */
const MAX_SUGGESTION_CANDIDATES = 300
/** A collection holding more of the shop than this says nothing about what a product is. */
const CATCH_ALL_SHARE = 0.5
const CATCH_ALL_FROM = 20

const PAIR_DAYS = 365
const PAIR_MIN_ORDERS = 2
const MAX_PAIRS = 8

export type SuggestionCandidate = {
  id: string
  title: string
  kinds: string[]
  pricePaise: number | null
  /** Real orders holding it in the last year. */
  sold: number
  /** Some variant can be bought now: stock left, stock not tracked, or made from other items. */
  inStock: boolean
}

/**
 * What kind of thing each product is: its type, then its collections, biggest first (Mice, then
 * Pulsar, then a sale), skipping the ones that hold half the shop (Best sellers).
 */
async function productKinds(
  tx: StoreTx,
  rows: { id: string; type: string | null }[],
): Promise<Map<string, string[]>> {
  const ids = rows.map((r) => r.id)
  const held = ids.length
    ? await tx
        .select({ productId: collectionProduct.productId, title: collection.title })
        .from(collectionProduct)
        .innerJoin(collection, eq(collection.id, collectionProduct.collectionId))
        .where(inArray(collectionProduct.productId, ids))
    : []
  const size = new Map<string, number>()
  for (const h of held) size.set(h.title, (size.get(h.title) ?? 0) + 1)
  const cap = rows.length >= CATCH_ALL_FROM ? rows.length * CATCH_ALL_SHARE : Infinity
  const byProduct = new Map<string, string[]>()
  for (const h of held) {
    if ((size.get(h.title) ?? 0) > cap) continue
    byProduct.set(h.productId, [...(byProduct.get(h.productId) ?? []), h.title])
  }
  return new Map(
    rows.map((r) => {
      const cols = (byProduct.get(r.id) ?? []).sort(
        (a, b) => (size.get(b) ?? 0) - (size.get(a) ?? 0) || a.localeCompare(b),
      )
      return [r.id, [...new Set([r.type?.trim() ?? '', ...cols])].filter(Boolean).slice(0, 3)]
    }),
  )
}

/** One of each kind in turn, so a shop of 2,000 mice still offers its grips and pads. */
function spread(all: SuggestionCandidate[], max: number): SuggestionCandidate[] {
  if (all.length <= max) return all
  const groups = new Map<string, SuggestionCandidate[]>()
  for (const c of all) {
    const key = c.kinds[0] ?? ''
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const queues = [...groups.values()]
  const out: SuggestionCandidate[] = []
  for (let i = 0; out.length < max; i++) {
    for (const q of queues) {
      const c = q[i]
      if (c && out.length < max) out.push(c)
    }
  }
  return out
}

export type SuggestionShop = {
  /** Every product on sale with its kinds, those on the Never suggest list too (they are still
   *  sold, so the cart still needs picks for them). */
  products: Map<string, SuggestionCandidate>
  candidates: SuggestionCandidate[]
}

/** Real orders per product in the last year: the best sellers among what a page names go first. */
async function soldCounts(tx: StoreTx, now: Date): Promise<Map<string, number>> {
  const rows = await tx
    .select({ id: variant.productId, orders: countDistinct(order.id) })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .where(
      and(
        notInArray(order.status, ['draft', 'cancelled']),
        eq(order.isTest, false),
        gte(order.placedAt, new Date(now.getTime() - PAIR_DAYS * 86_400_000)),
      ),
    )
    .groupBy(variant.productId)
  return new Map(rows.map((r) => [r.id, r.orders]))
}

/**
 * Products with a variant that can be bought now. One made from other items counts as in stock:
 * its own count says nothing, and this only orders a list, it never hides a product.
 */
async function inStockIds(tx: StoreTx): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ id: variant.productId })
    .from(variant)
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(
      and(
        eq(variant.hiddenOnStore, false),
        isNull(variant.archivedAt),
        or(
          eq(variant.trackInventory, false),
          sql`coalesce(${sellableStock.onHand}, 0) - coalesce(${sellableStock.reserved}, 0) > 0`,
          sql`exists (select 1 from ${variantComponent} where ${variantComponent.variantId} = ${variant.id})`,
        ),
      ),
    )
  return new Set(rows.map((r) => r.id))
}

/** The store's products as the AI sees them, newest first. */
export async function suggestionShop(tx: StoreTx, now: Date = new Date()): Promise<SuggestionShop> {
  const [rows, never, sold, inStock] = await Promise.all([
    tx
      .select({
        id: product.id,
        title: product.title,
        type: product.productType,
        pricePaise: min(variant.pricePaise),
      })
      .from(product)
      .innerJoin(variant, eq(variant.productId, product.id))
      .where(and(suggestible, eq(variant.hiddenOnStore, false)))
      .groupBy(product.id)
      .orderBy(desc(product.createdAt), desc(product.id)),
    neverSuggestIds(tx),
    soldCounts(tx, now),
    inStockIds(tx),
  ])
  const kinds = await productKinds(tx, rows)
  const all = rows.map((r) => ({
    id: r.id,
    title: r.title,
    kinds: kinds.get(r.id) ?? [],
    pricePaise: r.pricePaise,
    sold: sold.get(r.id) ?? 0,
    inStock: inStock.has(r.id),
  }))
  return {
    products: new Map(all.map((c) => [c.id, c])),
    candidates: spread(
      all.filter((c) => c.pricePaise !== null && !never.has(c.id)),
      MAX_SUGGESTION_CANDIDATES,
    ),
  }
}

/** A product's page as plain text, or null when the store has no such product on sale. */
export async function suggestionPage(
  tx: StoreTx,
  productId: string,
): Promise<{ title: string; description: string } | null> {
  const [row] = await tx
    .select({ title: product.title, description: product.description })
    .from(product)
    .where(and(eq(product.id, productId), suggestible))
  return row ? { title: row.title, description: descriptionText(row.description) } : null
}

/**
 * Products bought in the same real orders as this one in the last year, most orders first. A
 * pair counts only while both products are on sale and neither is on the Never suggest list, so
 * what sold with a discontinued mouse teaches nothing. One shared order is chance: two are needed.
 */
export async function boughtTogether(
  tx: StoreTx,
  productId: string,
  now: Date = new Date(),
): Promise<{ id: string; orders: number }[]> {
  const never = await neverSuggestIds(tx)
  if (never.has(productId)) return []
  const [self] = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.id, productId), suggestible))
  if (!self) return []
  const mine = alias(orderLine, 'mine')
  const mineVariant = alias(variant, 'mine_variant')
  const orders = countDistinct(order.id)
  const rows = await tx
    .select({ id: product.id, orders })
    .from(mine)
    .innerJoin(mineVariant, eq(mineVariant.id, mine.variantId))
    .innerJoin(order, eq(order.id, mine.orderId))
    .innerJoin(orderLine, eq(orderLine.orderId, order.id))
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(
        eq(mineVariant.productId, productId),
        ne(product.id, productId),
        suggestible,
        never.size ? notInArray(product.id, [...never]) : undefined,
        notInArray(order.status, ['draft', 'cancelled']),
        eq(order.isTest, false),
        gte(order.placedAt, new Date(now.getTime() - PAIR_DAYS * 86_400_000)),
      ),
    )
    .groupBy(product.id)
    .having(sql`count(distinct ${order.id}) >= ${PAIR_MIN_ORDERS}`)
    .orderBy(desc(orders), product.id)
    .limit(MAX_PAIRS)
  return rows
}
