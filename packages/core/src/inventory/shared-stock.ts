/**
 * SOURCE OF TRUTH KEYWORDS: shared stock writes, stockLinksOf, routeStockMove, setStockSource
 * WHAT:  Where a stock write for a variant that takes stock from another really lands: the
 *        source variant, quantity × multiplier, with a history note naming the linked variant.
 *        Also saves a link (Shared stock card on the variant page) and re-mirrors its rows.
 * WHY:   One helper every stock writer calls (`committed-stock.ts`, `routing-service.ts`,
 *        `levels.ts`), so reserve, release, pack, cancel and restock cannot drift apart.
 * WHERE: Reads need no helper: migration 0289's triggers keep a linked variant's
 *        `inventory_level` rows equal to floor(source available / multiplier) per location.
 */
import { inventoryAdjustment, inventoryLevel, newId, type StoreTx, variant } from '@commerce/db'
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { InventoryError } from './levels-error'
import {
  type StockLink,
  type StockLinkProblem,
  sharedStockNote,
  sourceQuantity,
  stockLinkProblem,
} from './shared-stock-rules'

export type ResolvedStockLink = StockLink & { linkedTitle: string }

/** The links of these variants (only the linked ones are in the map). */
export async function stockLinksOf(
  tx: StoreTx,
  variantIds: readonly string[],
): Promise<Map<string, ResolvedStockLink>> {
  const ids = [...new Set(variantIds)]
  const out = new Map<string, ResolvedStockLink>()
  if (ids.length === 0) return out
  const rows = await tx
    .select({
      id: variant.id,
      title: variant.title,
      source: variant.stockSourceVariantId,
      multiplier: variant.stockMultiplier,
    })
    .from(variant)
    .where(and(inArray(variant.id, ids), isNotNull(variant.stockSourceVariantId)))
  for (const r of rows) {
    if (!r.source) continue
    out.set(r.id, {
      sourceVariantId: r.source,
      multiplier: Math.max(1, r.multiplier ?? 1),
      linkedTitle: r.title,
    })
  }
  return out
}

/** One variant's link, or null when it keeps its own stock. */
export async function stockLinkOf(
  tx: StoreTx,
  variantId: string,
): Promise<ResolvedStockLink | null> {
  return (await stockLinksOf(tx, [variantId])).get(variantId) ?? null
}

/**
 * A stock move as it lands: on the source, quantity × multiplier, the note naming the linked
 * variant. A variant with its own stock comes back unchanged.
 */
export function routeStockMove<T extends { variantId: string; quantity: number }>(
  move: T,
  link: ResolvedStockLink | null | undefined,
  note?: string | null,
): T & { note: string | null } {
  if (!link) return { ...move, note: note ?? null }
  return {
    ...move,
    variantId: link.sourceVariantId,
    quantity: sourceQuantity(move.quantity, link),
    note: sharedStockNote(note, link.linkedTitle, link.multiplier),
  }
}

/**
 * These variants plus every variant sharing stock with them (their sources and the sources'
 * other linked variants): what a stock change can move, for low / out of stock events.
 */
export async function stockFamilyIds(tx: StoreTx, variantIds: readonly string[]) {
  const ids = [...new Set(variantIds)]
  if (ids.length === 0) return ids
  const links = await stockLinksOf(tx, ids)
  const roots = [...new Set([...ids, ...[...links.values()].map((l) => l.sourceVariantId)])]
  const linked = await tx
    .select({ id: variant.id })
    .from(variant)
    .where(inArray(variant.stockSourceVariantId, roots))
  return [...new Set([...roots, ...linked.map((r) => r.id)])]
}

export class SharedStockError extends InventoryError {
  constructor(
    readonly problem: StockLinkProblem,
    storeId: string,
  ) {
    super(`SHARED_STOCK_${problem.toUpperCase()}`, sharedStockMessage(problem), { storeId })
  }
}

function sharedStockMessage(problem: StockLinkProblem): string {
  switch (problem) {
    case 'self':
      return 'A variant cannot take stock from itself'
    case 'other_product':
      return 'Pick a variant of the same product'
    case 'source_is_linked':
      return 'That variant takes its stock from another one; pick the one that holds the stock'
    case 'variant_is_source':
      return 'Other variants take stock from this one, so it must keep its own stock'
    case 'bad_multiplier':
      return 'Pieces per sale must be a whole number, 1 or more'
    case 'source_missing':
      return 'Variant not found'
  }
}

export type SetStockSourceInput = {
  storeId: string
  variantId: string
  /** Null: the variant keeps its own stock again. */
  sourceVariantId: string | null
  multiplier: number
}

/**
 * Link a variant to the variant it takes stock from, or unlink it. Linking writes off the
 * variant's own count (logged, so the history explains where it went); unlinking leaves it at
 * zero until the merchant counts it. Either way its rows are re-mirrored at once.
 */
export async function setStockSource(tx: StoreTx, input: SetStockSourceInput) {
  const { storeId, variantId } = input
  const [target] = await tx
    .select({
      id: variant.id,
      productId: variant.productId,
      stockSourceVariantId: variant.stockSourceVariantId,
    })
    .from(variant)
    .where(eq(variant.id, variantId))
    .for('update')
  if (!target) throw new SharedStockError('source_missing', storeId)
  // Every variant of the product, locked: two links saved at once cannot build a chain.
  const siblings = await tx
    .select({
      id: variant.id,
      productId: variant.productId,
      stockSourceVariantId: variant.stockSourceVariantId,
      title: variant.title,
    })
    .from(variant)
    .where(eq(variant.productId, target.productId))
    .orderBy(variant.id)
    .for('update')

  if (input.sourceVariantId) {
    const source = siblings.find((s) => s.id === input.sourceVariantId) ?? null
    const linkedToVariant = siblings.filter((s) => s.stockSourceVariantId === variantId).length
    const problem = stockLinkProblem({
      variant: target,
      source,
      multiplier: input.multiplier,
      linkedToVariant,
    })
    if (problem) throw new SharedStockError(problem, storeId)
    if (!target.stockSourceVariantId) await writeOffOwnStock(tx, storeId, variantId, source?.title)
  }

  await tx
    .update(variant)
    .set({
      stockSourceVariantId: input.sourceVariantId,
      stockMultiplier: input.sourceVariantId ? input.multiplier : null,
    })
    .where(eq(variant.id, variantId))
  await tx.execute(sql`select stock_link_resync(${variantId})`)
  // What the variant sells online now: the mirror for a pack, zero once unlinked.
  const [sellable] = await tx
    .select({
      available: sql<number>`coalesce(sum(${inventoryLevel.onHand} - ${inventoryLevel.reserved}), 0)::int`,
    })
    .from(inventoryLevel)
    .where(and(eq(inventoryLevel.variantId, variantId), eq(inventoryLevel.fulfilsOnline, true)))
  return {
    variantId,
    sourceVariantId: input.sourceVariantId,
    multiplier: input.sourceVariantId ? input.multiplier : null,
    available: Number(sellable?.available ?? 0),
  }
}

/** The variant's own count leaves the history as it starts taking stock from `sourceTitle`. */
async function writeOffOwnStock(
  tx: StoreTx,
  storeId: string,
  variantId: string,
  sourceTitle: string | undefined,
) {
  const rows = await tx
    .select({ locationId: inventoryLevel.locationId, onHand: inventoryLevel.onHand })
    .from(inventoryLevel)
    .where(and(eq(inventoryLevel.variantId, variantId), ne(inventoryLevel.onHand, 0)))
  if (rows.length === 0) return
  await tx.insert(inventoryAdjustment).values(
    rows.map((r) => ({
      id: newId(),
      storeId,
      variantId,
      locationId: r.locationId,
      delta: -r.onHand,
      reason: 'other' as const,
      note: `Now takes stock from ${sourceTitle ?? 'another variant'}`,
    })),
  )
}
