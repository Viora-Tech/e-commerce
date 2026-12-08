/**
 * SOURCE OF TRUTH KEYWORDS: made from other items, bundles, kits, variant components, pack variants
 * WHAT:  The pure rules of a variant made from other items: one or more component variants (any
 *        product of the store), `quantity` of each per unit sold. Skates Speed / 40 = Speed / 20
 *        x2; HMLAB combo = Hub x1 + Short cable x1 + Long cable x1.
 * WHY:   One real count per component must drive every bundle built from it.
 * WHERE: Database side in `shared-stock.ts` (routing writes) and migration 0290 (mirror
 *        triggers, which repeat `bundleAvailable` in SQL). No database here; client-safe.
 */

export type BundleComponent = {
  /** The variant that holds the real count. */
  variantId: string
  /** Units of the component one unit of the bundle uses; a whole number, at least 1. */
  quantity: number
}

/** Largest quantity per unit the admin accepts (a typo guard, not a business rule). */
export const BUNDLE_QUANTITY_MAX = 10_000
/** Most components one bundle may have. */
export const BUNDLE_COMPONENTS_MAX = 20

/** Whole units of one component's free stock: never below zero. */
export function unitsFrom(available: number, quantity: number): number {
  if (quantity < 1) return 0
  return Math.floor(Math.max(0, available) / quantity)
}

/**
 * What a bundle can sell: the fewest whole units any component covers. No components (or a
 * deleted one, passed as available 0) sells nothing.
 */
export function bundleAvailable(
  components: readonly { available: number; quantity: number }[],
): number {
  if (components.length === 0) return 0
  return Math.min(...components.map((c) => unitsFrom(c.available, c.quantity)))
}

/** The stock-history note on a component's row, naming the bundle that moved it. */
export function bundleNote(
  note: string | null | undefined,
  bundleTitle: string,
  perUnit: number,
): string {
  const via = `${bundleTitle}, ${perUnit} per unit`
  return note ? `${note} (via ${via})` : `Via ${via}`
}

export type BundleProblem =
  | 'self'
  | 'duplicate'
  | 'too_many'
  | 'bad_quantity'
  | 'component_missing'
  | 'component_is_bundle'
  | 'variant_is_component'

type ComponentCandidate = {
  id: string
  /** It is a bundle itself (has components of its own). */
  isBundle: boolean
  archived: boolean
}

/**
 * Why a recipe cannot be saved, or null when it can. `found` holds the component variants that
 * exist in this store; `usedIn` is how many bundles already use `variantId` as a component (it
 * cannot become a bundle while it is one: one level only). An empty list is always fine (the
 * variant keeps its own stock again).
 */
export function bundleProblem(input: {
  variantId: string
  components: readonly BundleComponent[]
  found: readonly ComponentCandidate[]
  usedIn: number
}): BundleProblem | null {
  const { variantId, components } = input
  if (components.length === 0) return null
  if (components.length > BUNDLE_COMPONENTS_MAX) return 'too_many'
  const ids = components.map((c) => c.variantId)
  if (ids.includes(variantId)) return 'self'
  if (new Set(ids).size !== ids.length) return 'duplicate'
  for (const c of components) {
    if (!Number.isInteger(c.quantity) || c.quantity < 1 || c.quantity > BUNDLE_QUANTITY_MAX) {
      return 'bad_quantity'
    }
  }
  for (const id of ids) {
    const found = input.found.find((f) => f.id === id)
    if (!found || found.archived) return 'component_missing'
    if (found.isBundle) return 'component_is_bundle'
  }
  if (input.usedIn > 0) return 'variant_is_component'
  return null
}
