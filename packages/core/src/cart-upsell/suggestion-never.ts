/** SOURCE OF TRUTH: the cart's Never suggest list and approved AI picks, as the live cart reads them — WHAT: the products a merchant never wants suggested (read, replace) and the approved picks of the products in a cart / WHY: the storefront's suggestion order and the AI run read the same two facts; nothing here calls a model */
import { cartSuggestion, cartSuggestionNever, product, type StoreTx } from '@commerce/db'
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { StoreContext } from '../context'

/** Longest Never suggest list. */
export const MAX_NEVER_SUGGEST = 200

/** Ids on the store's Never suggest list. */
export async function neverSuggestIds(tx: StoreTx): Promise<Set<string>> {
  const rows = await tx.select({ id: cartSuggestionNever.productId }).from(cartSuggestionNever)
  return new Set(rows.map((r) => r.id))
}

/** The list with titles, in the order products were added. */
export async function neverSuggestList(tx: StoreTx): Promise<{ id: string; title: string }[]> {
  return tx
    .select({ id: product.id, title: product.title })
    .from(cartSuggestionNever)
    .innerJoin(product, eq(product.id, cartSuggestionNever.productId))
    .orderBy(asc(cartSuggestionNever.createdAt), asc(product.title))
}

/** Replaces the list. Ids that are not this store's products are dropped; unchanged rows stay. */
export async function saveNeverSuggest(
  ctx: StoreContext,
  ids: string[],
): Promise<{ id: string; title: string }[]> {
  const wanted = [...new Set(ids)].slice(0, MAX_NEVER_SUGGEST)
  const known = wanted.length
    ? await ctx.tx.select({ id: product.id }).from(product).where(inArray(product.id, wanted))
    : []
  const next = new Set(known.map((r) => r.id))
  const now = await neverSuggestIds(ctx.tx)
  const gone = [...now].filter((id) => !next.has(id))
  const added = wanted.filter((id) => next.has(id) && !now.has(id))
  if (gone.length) {
    await ctx.tx.delete(cartSuggestionNever).where(inArray(cartSuggestionNever.productId, gone))
  }
  if (added.length) {
    await ctx.tx
      .insert(cartSuggestionNever)
      .values(added.map((productId) => ({ storeId: ctx.storeId, productId })))
      .onConflictDoNothing()
  }
  return neverSuggestList(ctx.tx)
}

/**
 * Approved AI picks for these products, product by product in the order given. Only what the
 * merchant approved (`live`): a proposal waiting for approval is never read here.
 */
export async function approvedSuggestionIds(tx: StoreTx, productIds: string[]): Promise<string[]> {
  if (productIds.length === 0) return []
  const rows = await tx
    .select({ productId: cartSuggestion.productId, live: cartSuggestion.live })
    .from(cartSuggestion)
    .where(and(inArray(cartSuggestion.productId, productIds), isNotNull(cartSuggestion.live)))
  const byProduct = new Map(rows.map((r) => [r.productId, r.live ?? []]))
  return productIds.flatMap((id) => (byProduct.get(id) ?? []).map((p) => p.productId))
}
