/** SOURCE OF TRUTH: the Browse picker's variant ticks
 * WHAT:  Picks with partly ticked products: `ids` are the ticked rows, `partial` maps a product
 *        id to its ticked variants when only some are (a product in `ids` not in `partial` has
 *        every variant). Unticking one variant of a whole product leaves it partly ticked;
 *        ticking the last one left makes it whole; unticking the last one unticks the product.
 * WHY:   Owner, 30 Nov 2026: a product rule can hold single variants, ticked like Shopify's
 *        product picker. Pure, so the ticks are tested.
 * WHERE: resource-pick-dialog.tsx.
 */
import type { PickItem } from './resource-pick-types'

export type VariantPicks = { ids: string[]; partial: Record<string, string[]> }

/** These products' partial ticks dropped (ticked or unticked whole). */
export const withoutPartial = (
  partial: Record<string, string[]>,
  ids: readonly string[],
): Record<string, string[]> =>
  Object.fromEntries(Object.entries(partial).filter(([id]) => !ids.includes(id)))

/** Ticks or unticks one variant of a product row. */
export function toggleVariantPick(
  picks: VariantPicks,
  item: PickItem,
  variantId: string,
  on: boolean,
): VariantPicks {
  const all = (item.variants ?? []).map((v) => v.id)
  const current = picks.partial[item.id] ?? (picks.ids.includes(item.id) ? all : [])
  const next = on
    ? [...current.filter((id) => id !== variantId), variantId]
    : current.filter((id) => id !== variantId)
  const rest = picks.ids.filter((id) => id !== item.id)
  const whole = all.every((id) => next.includes(id))
  return {
    ids: next.length === 0 ? rest : [...rest, item.id],
    partial:
      next.length === 0 || whole
        ? withoutPartial(picks.partial, [item.id])
        : { ...picks.partial, [item.id]: all.filter((id) => next.includes(id)) },
  }
}
