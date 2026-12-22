/** SOURCE OF TRUTH: "What customers can ask for" rules — WHAT: the store's own rules for a brand, a collection or a product (warranty length or none, refund allowed, exchange allowed), the brands they can name and the collections each product is in / WHY: some items are covered longer, or are final sale; a request, a claim and the Settings page read the same rows */
import {
  collection,
  collectionProduct,
  media,
  product,
  productMedia,
  warrantyRule,
} from '@commerce/db'
import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { WARRANTY_LENGTH_MAX, WARRANTY_UNITS, type WarrantyRuleRow } from './policy'

export const WarrantyRuleSchema = z
  .object({
    id: z.uuid().optional(),
    kind: z.enum(['brand', 'product', 'collection']),
    brand: z.string().trim().max(200).nullish(),
    productId: z.uuid().nullish(),
    collectionId: z.uuid().nullish(),
    /** Null or 0: no warranty, so claims are off for these items. */
    length: z.number().int().min(0).max(WARRANTY_LENGTH_MAX).nullable(),
    unit: z.enum(WARRANTY_UNITS).nullable(),
    askSerial: z.boolean(),
    /** The customer may ask for money back. */
    refundAllowed: z.boolean().default(true),
    /** The customer may ask for another size or colour (when exchanges are on). */
    exchangeAllowed: z.boolean().default(true),
  })
  .refine(
    (r) =>
      r.kind === 'brand'
        ? Boolean(r.brand)
        : r.kind === 'product'
          ? Boolean(r.productId)
          : Boolean(r.collectionId),
    { message: 'Choose the brand, the collection or the product' },
  )
  .refine((r) => !r.length || r.unit !== null, { message: 'Choose how long' })

/** Every rule, oldest first: when a product is in two collections with rules, the older one wins. */
export async function warrantyRuleRows(ctx: StoreContext): Promise<WarrantyRuleRow[]> {
  return ctx.tx
    .select({
      id: warrantyRule.id,
      kind: warrantyRule.kind,
      brand: warrantyRule.brand,
      productId: warrantyRule.productId,
      collectionId: warrantyRule.collectionId,
      length: warrantyRule.length,
      unit: warrantyRule.unit,
      askSerial: warrantyRule.askSerial,
      refundAllowed: warrantyRule.refundAllowed,
      exchangeAllowed: warrantyRule.exchangeAllowed,
    })
    .from(warrantyRule)
    .where(eq(warrantyRule.storeId, ctx.storeId))
    .orderBy(asc(warrantyRule.createdAt), asc(warrantyRule.id))
}

/** The collections each product is in, for collection rules. Empty when none are asked for. */
export async function productCollectionIds(
  ctx: StoreContext,
  productIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (productIds.length === 0) return out
  const rows = await ctx.tx
    .select({
      productId: collectionProduct.productId,
      collectionId: collectionProduct.collectionId,
    })
    .from(collectionProduct)
    .where(
      and(
        eq(collectionProduct.storeId, ctx.storeId),
        inArray(collectionProduct.productId, [...new Set(productIds)]),
      ),
    )
  for (const r of rows) out.set(r.productId, [...(out.get(r.productId) ?? []), r.collectionId])
  return out
}

/** The rules with the names the Settings table shows: brands, collections, then products. */
export async function listWarrantyRules(ctx: StoreContext) {
  const rows = await ctx.tx
    .select({
      id: warrantyRule.id,
      kind: warrantyRule.kind,
      brand: warrantyRule.brand,
      productId: warrantyRule.productId,
      collectionId: warrantyRule.collectionId,
      length: warrantyRule.length,
      unit: warrantyRule.unit,
      askSerial: warrantyRule.askSerial,
      refundAllowed: warrantyRule.refundAllowed,
      exchangeAllowed: warrantyRule.exchangeAllowed,
      productTitle: product.title,
      collectionTitle: collection.title,
      imageUrl: sql<
        string | null
      >`(select m.url from ${productMedia} pm join ${media} m on m.id = pm.media_id where pm.product_id = ${product.id} order by pm.position limit 1)`,
    })
    .from(warrantyRule)
    .leftJoin(product, eq(product.id, warrantyRule.productId))
    .leftJoin(collection, eq(collection.id, warrantyRule.collectionId))
    .where(eq(warrantyRule.storeId, ctx.storeId))
    .orderBy(
      sql`case ${warrantyRule.kind} when 'brand' then 0 when 'collection' then 1 else 2 end`,
      asc(sql`lower(coalesce(${warrantyRule.brand}, ${collection.title}, ${product.title}))`),
    )
  const counts = await ruleProductCounts(
    ctx,
    rows.flatMap((r) => (r.kind === 'brand' && r.brand ? [r.brand] : [])),
    rows.flatMap((r) => (r.kind === 'collection' && r.collectionId ? [r.collectionId] : [])),
  )
  return rows.map((r) => ({
    ...r,
    /** How many products a brand or collection rule covers ("· 12 products"); null for a product rule. */
    productCount:
      r.kind === 'brand'
        ? (counts.brands.get(r.brand?.trim().toLowerCase() ?? '') ?? 0)
        : r.kind === 'collection'
          ? (counts.collections.get(r.collectionId ?? '') ?? 0)
          : null,
  }))
}

/** Products (not archived, not system fixtures) per brand and per collection: one grouped query each. */
async function ruleProductCounts(
  ctx: StoreContext,
  brands: readonly string[],
  collectionIds: readonly string[],
): Promise<{ brands: Map<string, number>; collections: Map<string, number> }> {
  const out = { brands: new Map<string, number>(), collections: new Map<string, number>() }
  const live = and(
    eq(product.storeId, ctx.storeId),
    ne(product.status, 'archived'),
    eq(product.isSystemTest, false),
  )
  if (brands.length > 0) {
    const key = sql<string>`lower(trim(${product.vendor}))`
    const rows = await ctx.tx
      .select({ brand: key, count: sql<number>`count(*)::int` })
      .from(product)
      .where(and(live, inArray(key, [...new Set(brands.map((b) => b.trim().toLowerCase()))])))
      .groupBy(key)
    for (const r of rows) out.brands.set(r.brand, r.count)
  }
  if (collectionIds.length > 0) {
    const rows = await ctx.tx
      .select({ collectionId: collectionProduct.collectionId, count: sql<number>`count(*)::int` })
      .from(collectionProduct)
      .innerJoin(product, eq(product.id, collectionProduct.productId))
      .where(
        and(
          live,
          eq(collectionProduct.storeId, ctx.storeId),
          inArray(collectionProduct.collectionId, [...new Set(collectionIds)]),
        ),
      )
      .groupBy(collectionProduct.collectionId)
    for (const r of rows) out.collections.set(r.collectionId, r.count)
  }
  return out
}

/** The brands the store sells (`product.vendor`), for the rule and the brand claim pickers. */
export async function storeBrands(ctx: StoreContext): Promise<string[]> {
  const rows = await ctx.tx
    .selectDistinct({ brand: product.vendor })
    .from(product)
    .where(and(eq(product.storeId, ctx.storeId), isNotNull(product.vendor), ne(product.vendor, '')))
    .orderBy(asc(product.vendor))
  return rows.flatMap((r) => (r.brand ? [r.brand] : []))
}

/** Adds a rule, or changes one. One rule per brand, collection and product: a second is refused. */
export async function saveWarrantyRule(
  ctx: StoreContext,
  raw: z.input<typeof WarrantyRuleSchema>,
): Promise<{ id: string }> {
  const input = WarrantyRuleSchema.parse(raw)
  const brand = input.kind === 'brand' ? (input.brand ?? '') : null
  const productId = input.kind === 'product' ? (input.productId ?? null) : null
  const collectionId = input.kind === 'collection' ? (input.collectionId ?? null) : null
  if (collectionId) {
    const [c] = await ctx.tx
      .select({ id: collection.id })
      .from(collection)
      .where(and(eq(collection.id, collectionId), eq(collection.storeId, ctx.storeId)))
    if (!c) {
      throw new CommerceError('WARRANTY_RULE', 'Collection not found.', { storeId: ctx.storeId })
    }
  }
  if (productId) {
    const [p] = await ctx.tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.storeId, ctx.storeId)))
    if (!p) throw new CommerceError('WARRANTY_RULE', 'Product not found.', { storeId: ctx.storeId })
  }
  const [taken] = await ctx.tx
    .select({ id: warrantyRule.id })
    .from(warrantyRule)
    .where(
      and(
        eq(warrantyRule.storeId, ctx.storeId),
        brand !== null
          ? sql`lower(${warrantyRule.brand}) = ${brand.toLowerCase()}`
          : collectionId !== null
            ? eq(warrantyRule.collectionId, collectionId)
            : eq(warrantyRule.productId, productId as string),
        input.id ? ne(warrantyRule.id, input.id) : undefined,
      ),
    )
  if (taken) {
    throw new CommerceError(
      'WARRANTY_RULE',
      brand !== null
        ? `${brand} already has a rule.`
        : collectionId !== null
          ? 'This collection already has a rule.'
          : 'This product already has one.',
      { storeId: ctx.storeId },
    )
  }
  const none = !input.length
  const values = {
    kind: input.kind,
    brand,
    productId,
    collectionId,
    length: none ? null : input.length,
    unit: none ? null : input.unit,
    askSerial: none ? false : input.askSerial,
    refundAllowed: input.refundAllowed,
    exchangeAllowed: input.exchangeAllowed,
  }
  const [row] = input.id
    ? await ctx.tx
        .update(warrantyRule)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(warrantyRule.id, input.id), eq(warrantyRule.storeId, ctx.storeId)))
        .returning({ id: warrantyRule.id })
    : await ctx.tx
        .insert(warrantyRule)
        .values({ ...values, storeId: ctx.storeId })
        .returning({ id: warrantyRule.id })
  if (!row)
    throw new CommerceError('WARRANTY_RULE', 'This rule is gone. Reload the page.', {
      storeId: ctx.storeId,
    })
  return row
}

export async function deleteWarrantyRule(ctx: StoreContext, id: string): Promise<boolean> {
  const gone = await ctx.tx
    .delete(warrantyRule)
    .where(and(eq(warrantyRule.id, id), eq(warrantyRule.storeId, ctx.storeId)))
    .returning({ id: warrantyRule.id })
  return gone.length > 0
}
