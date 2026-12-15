import 'server-only'
import type { StoreTx } from '@commerce/db'
import { productOption, productOptionValue } from '@commerce/db'
import { and, asc, inArray, sql } from 'drizzle-orm'

/** Option names that mean colour, in the languages stores use (Colour, Color, Rang …). */
const COLOUR_NAME = sql`lower(${productOption.name}) ~ '^(colou?r|colours?|colors?|rang|shade)$'`

/**
 * Each product's colour option values in order, for the Blocks theme's card swatches. Products
 * with no colour option are left out.
 */
export async function cardSwatches(tx: StoreTx, ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({ productId: productOption.productId, value: productOptionValue.value })
    .from(productOptionValue)
    .innerJoin(productOption, sql`${productOption.id} = ${productOptionValue.optionId}`)
    .where(and(inArray(productOption.productId, ids), COLOUR_NAME))
    .orderBy(asc(productOption.position), asc(productOptionValue.position))
  const out = new Map<string, string[]>()
  for (const r of rows) out.set(r.productId, [...(out.get(r.productId) ?? []), r.value])
  return out
}
