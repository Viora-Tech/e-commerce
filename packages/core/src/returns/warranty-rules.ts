/** SOURCE OF TRUTH: "Warranty length by product or brand" — WHAT: the store's own warranty rules (a brand's or a product's length, or no warranty), and the brands and products they can name / WHY: some items are covered longer than the usual warranty; a claim and the Settings page read the same rows */
import { media, product, productMedia, warrantyRule } from '@commerce/db'
import { and, asc, eq, isNotNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { WARRANTY_LENGTH_MAX, WARRANTY_UNITS, type WarrantyRuleRow } from './policy'

export const WarrantyRuleSchema = z
  .object({
    id: z.uuid().optional(),
    kind: z.enum(['brand', 'product']),
    brand: z.string().trim().max(200).nullish(),
    productId: z.uuid().nullish(),
    /** Null: no warranty, so claims are off for these items. */
    length: z.number().int().min(1).max(WARRANTY_LENGTH_MAX).nullable(),
    unit: z.enum(WARRANTY_UNITS).nullable(),
    askSerial: z.boolean(),
  })
  .refine((r) => (r.kind === 'brand' ? Boolean(r.brand) : Boolean(r.productId)), {
    message: 'Choose the brand or the product',
  })
  .refine((r) => (r.length === null) === (r.unit === null), { message: 'Choose how long' })

export async function warrantyRuleRows(ctx: StoreContext): Promise<WarrantyRuleRow[]> {
  return ctx.tx
    .select({
      kind: warrantyRule.kind,
      brand: warrantyRule.brand,
      productId: warrantyRule.productId,
      length: warrantyRule.length,
      unit: warrantyRule.unit,
      askSerial: warrantyRule.askSerial,
    })
    .from(warrantyRule)
    .where(eq(warrantyRule.storeId, ctx.storeId))
}

/** The rules with the names the Settings table shows, brands first, then products. */
export async function listWarrantyRules(ctx: StoreContext) {
  const rows = await ctx.tx
    .select({
      id: warrantyRule.id,
      kind: warrantyRule.kind,
      brand: warrantyRule.brand,
      productId: warrantyRule.productId,
      length: warrantyRule.length,
      unit: warrantyRule.unit,
      askSerial: warrantyRule.askSerial,
      productTitle: product.title,
      imageUrl: sql<
        string | null
      >`(select m.url from ${productMedia} pm join ${media} m on m.id = pm.media_id where pm.product_id = ${product.id} order by pm.position limit 1)`,
    })
    .from(warrantyRule)
    .leftJoin(product, eq(product.id, warrantyRule.productId))
    .where(eq(warrantyRule.storeId, ctx.storeId))
    .orderBy(
      asc(warrantyRule.kind),
      asc(sql`lower(coalesce(${warrantyRule.brand}, ${product.title}))`),
    )
  return rows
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

/** Adds a rule, or changes one. One rule per brand and per product: a second is refused. */
export async function saveWarrantyRule(
  ctx: StoreContext,
  raw: z.input<typeof WarrantyRuleSchema>,
): Promise<{ id: string }> {
  const input = WarrantyRuleSchema.parse(raw)
  const brand = input.kind === 'brand' ? (input.brand ?? '') : null
  const productId = input.kind === 'product' ? (input.productId ?? null) : null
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
          : eq(warrantyRule.productId, productId as string),
        input.id ? ne(warrantyRule.id, input.id) : undefined,
      ),
    )
  if (taken) {
    throw new CommerceError(
      'WARRANTY_RULE',
      brand !== null ? `${brand} already has a warranty length.` : 'This product already has one.',
      { storeId: ctx.storeId },
    )
  }
  const values = {
    kind: input.kind,
    brand,
    productId,
    length: input.length,
    unit: input.unit,
    askSerial: input.length === null ? false : input.askSerial,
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
