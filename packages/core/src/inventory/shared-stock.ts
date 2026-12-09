/**
 * SOURCE OF TRUTH KEYWORDS: made from other items, bundles, bundlesOf, routeStockMove, setBundleComponents
 * WHAT:  Where a stock write for a bundle (a variant made from other items) really lands: each
 *        component, quantity × its per-unit quantity, with a history note naming the bundle.
 *        Also saves a bundle's recipe (Made from other items card on the variant page).
 * WHY:   One helper every stock writer calls (`committed-stock.ts`, `routing-service.ts`,
 *        `levels.ts`), so reserve, release, pack, cancel and restock cannot drift apart.
 * WHERE: Reads need no helper: migration 0290's triggers keep a bundle's `inventory_level` rows
 *        equal to min over components of floor(component available / quantity) per location.
 *        File name kept from 0289's "shared stock" (one source), which this generalises.
 */
import {
  inventoryAdjustment,
  inventoryLevel,
  newId,
  product,
  type StoreTx,
  variant,
  variantComponent,
} from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { InventoryError } from './levels-error'
import {
  type BundleComponent,
  type BundleProblem,
  bundleNote,
  bundleProblem,
} from './shared-stock-rules'

export type ResolvedBundle = {
  /** The bundle's name in stock history ("Via Speed / 40, 2 per unit"). */
  title: string
  components: BundleComponent[]
  /** A component was deleted: the bundle sells nothing until its recipe is saved again. */
  broken: boolean
}

const DEFAULT_TITLE = /^(default( title)?)?$/i

/** "Hub" for a single-variant product, "Skates / Speed / 20" otherwise. */
export function itemLabel(productTitle: string, variantTitle: string): string {
  return DEFAULT_TITLE.test(variantTitle.trim())
    ? productTitle
    : `${productTitle} / ${variantTitle}`
}

/** The recipes of these variants (only bundles are in the map). */
export async function bundlesOf(
  tx: StoreTx,
  variantIds: readonly string[],
): Promise<Map<string, ResolvedBundle>> {
  const ids = [...new Set(variantIds)]
  const out = new Map<string, ResolvedBundle>()
  if (ids.length === 0) return out
  const rows = await tx
    .select({
      id: variant.id,
      title: variant.title,
      productTitle: product.title,
      component: variantComponent.componentVariantId,
      quantity: variantComponent.quantity,
    })
    .from(variantComponent)
    .innerJoin(variant, eq(variant.id, variantComponent.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .where(inArray(variantComponent.variantId, ids))
    .orderBy(variantComponent.variantId, variantComponent.componentVariantId)
  for (const r of rows) {
    const title = DEFAULT_TITLE.test(r.title.trim()) ? r.productTitle : r.title
    const b = out.get(r.id) ?? { title, components: [], broken: false }
    if (r.component) b.components.push({ variantId: r.component, quantity: r.quantity })
    else b.broken = true
    out.set(r.id, b)
  }
  return out
}

/** One variant's recipe, or null when it keeps its own stock. */
export async function bundleOf(tx: StoreTx, variantId: string): Promise<ResolvedBundle | null> {
  return (await bundlesOf(tx, [variantId])).get(variantId) ?? null
}

/**
 * A stock move as it lands: one move per component, quantity × its per-unit quantity, the note
 * naming the bundle. A variant with its own stock comes back as the one move, unchanged.
 */
export function routeStockMove<T extends { variantId: string; quantity: number }>(
  move: T,
  bundle: ResolvedBundle | null | undefined,
  note?: string | null,
): (T & { note: string | null })[] {
  if (!bundle) return [{ ...move, note: note ?? null }]
  return bundle.components.map((c) => ({
    ...move,
    variantId: c.variantId,
    quantity: move.quantity * c.quantity,
    note: bundleNote(note, bundle.title, c.quantity),
  }))
}

/** Bundles made from any of these variants. */
export async function bundlesUsing(tx: StoreTx, componentIds: readonly string[]) {
  const ids = [...new Set(componentIds)]
  if (ids.length === 0) return []
  const rows = await tx
    .selectDistinct({ id: variantComponent.variantId })
    .from(variantComponent)
    .where(inArray(variantComponent.componentVariantId, ids))
  return rows.map((r) => r.id)
}

/**
 * These variants plus every variant sharing stock with them (a bundle's components, and every
 * bundle made from those): what a stock change can move, for low / out of stock events.
 */
export async function stockFamilyIds(tx: StoreTx, variantIds: readonly string[]) {
  const ids = [...new Set(variantIds)]
  if (ids.length === 0) return ids
  const bundles = await bundlesOf(tx, ids)
  const roots = [
    ...new Set([
      ...ids,
      ...[...bundles.values()].flatMap((b) => b.components.map((c) => c.variantId)),
    ]),
  ]
  return [...new Set([...roots, ...(await bundlesUsing(tx, roots))])]
}

export class BundleError extends InventoryError {
  constructor(
    readonly problem: BundleProblem,
    storeId: string,
  ) {
    super(`BUNDLE_${problem.toUpperCase()}`, bundleMessage(problem), { storeId })
  }
}

function bundleMessage(problem: BundleProblem): string {
  switch (problem) {
    case 'self':
      return 'A variant cannot be made from itself'
    case 'duplicate':
      return 'Each item can be added once; change its quantity instead'
    case 'too_many':
      return 'A variant can be made from at most 20 items'
    case 'bad_quantity':
      return 'Quantity must be a whole number from 1 to 10,000'
    case 'component_missing':
      return 'An item was not found or is archived'
    case 'component_is_bundle':
      return 'An item is made from other items itself; pick the items that hold the stock'
    case 'variant_is_component':
      return 'Other variants are made from this one, so it must keep its own stock'
  }
}

export type SetBundleComponentsInput = {
  storeId: string
  variantId: string
  /** Empty: the variant keeps its own stock again. */
  components: BundleComponent[]
}

/**
 * Save what a variant is made from, or clear it. Becoming a bundle writes off the variant's own
 * count (logged, so the history explains where it went); clearing leaves it at zero until the
 * merchant counts it. Either way its rows are re-mirrored at once (trigger on the recipe table).
 */
export async function setBundleComponents(tx: StoreTx, input: SetBundleComponentsInput) {
  const { storeId, variantId, components } = input
  const ids = components.map((c) => c.variantId)
  // The variant and its items, locked in id order: two recipes saved at once cannot build a chain.
  const locked = await tx
    .select({
      id: variant.id,
      title: variant.title,
      productId: variant.productId,
      productTitle: product.title,
      archived: sql<boolean>`(${variant.archivedAt} is not null or ${product.status} = 'archived')`,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(inArray(variant.id, [...new Set([variantId, ...ids])]), eq(variant.storeId, storeId)),
    )
    .orderBy(variant.id)
    .for('update', { of: variant })
  const target = locked.find((v) => v.id === variantId)
  if (!target) throw new BundleError('component_missing', storeId)
  const bundleIds = new Set(
    ids.length === 0
      ? []
      : (
          await tx
            .selectDistinct({ id: variantComponent.variantId })
            .from(variantComponent)
            .where(inArray(variantComponent.variantId, ids))
        ).map((r) => r.id),
  )
  const [used] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(variantComponent)
    .where(eq(variantComponent.componentVariantId, variantId))
  const problem = bundleProblem({
    variantId,
    components,
    found: locked.map((v) => ({ id: v.id, isBundle: bundleIds.has(v.id), archived: v.archived })),
    usedIn: Number(used?.n ?? 0),
  })
  if (problem) throw new BundleError(problem, storeId)

  const was = await bundleOf(tx, variantId)
  if (!was && components.length > 0) {
    const names = components.map((c) => {
      const v = locked.find((l) => l.id === c.variantId)
      return `${v ? itemLabel(v.productTitle, v.title) : 'item'} ×${c.quantity}`
    })
    await writeOffOwnStock(tx, storeId, variantId, names.join(', '))
  }
  // Rewritten whole; the recipe table's trigger re-mirrors the variant's rows each time.
  await tx.delete(variantComponent).where(eq(variantComponent.variantId, variantId))
  if (components.length > 0) {
    await tx.insert(variantComponent).values(
      components.map((c) => ({
        id: newId(),
        storeId,
        variantId,
        componentVariantId: c.variantId,
        quantity: c.quantity,
      })),
    )
  }
  // 0289's columns stay true for a same-product one-item recipe, for a same-day rollback.
  const only = components.length === 1 ? components[0] : undefined
  const legacy =
    only && locked.find((v) => v.id === only.variantId)?.productId === target.productId
      ? only
      : null
  await tx
    .update(variant)
    .set({
      stockSourceVariantId: legacy?.variantId ?? null,
      stockMultiplier: legacy?.quantity ?? null,
    })
    .where(eq(variant.id, variantId))
  // What the variant sells online now: the mirror for a bundle, zero once cleared.
  const [sellable] = await tx
    .select({
      available: sql<number>`coalesce(sum(${inventoryLevel.onHand} - ${inventoryLevel.reserved}), 0)::int`,
    })
    .from(inventoryLevel)
    .where(and(eq(inventoryLevel.variantId, variantId), eq(inventoryLevel.fulfilsOnline, true)))
  return { variantId, components, available: Number(sellable?.available ?? 0) }
}

/** The variant's own count leaves the history as it starts being made from other items. */
async function writeOffOwnStock(tx: StoreTx, storeId: string, variantId: string, names: string) {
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
      note: `Now made from ${names}`,
    })),
  )
}
