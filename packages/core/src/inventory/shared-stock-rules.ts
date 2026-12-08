/**
 * SOURCE OF TRUTH KEYWORDS: shared stock, takes stock from, pack variants, stock multiplier
 * WHAT:  The pure rules of shared stock: a variant that takes its stock from another variant of
 *        the same product, `multiplier` pieces per unit sold (Speed / 40 uses 2 of Speed / 20).
 * WHY:   Waimers cuts 160-skate packs into 20/40/80 packs; one real count must drive every pack.
 * WHERE: Database side in `shared-stock.ts` (routing writes) and migration 0289 (mirror
 *        triggers, which repeat `linkedAvailable` in SQL). No database here; client-safe.
 */

export type StockLink = {
  /** The variant that holds the real count. */
  sourceVariantId: string
  /** Pieces of the source one unit of the linked variant uses; a whole number, at least 1. */
  multiplier: number
}

/** Largest pieces-per-sale the admin accepts (a typo guard, not a business rule). */
export const STOCK_MULTIPLIER_MAX = 10_000

/** What a linked variant can sell: whole units only, never below zero. */
export function linkedAvailable(sourceAvailable: number, multiplier: number): number {
  if (multiplier < 1) return 0
  return Math.floor(Math.max(0, sourceAvailable) / multiplier)
}

/** Source pieces a move of `quantity` linked units takes (or gives back). */
export function sourceQuantity(quantity: number, link: StockLink | null | undefined): number {
  return link ? quantity * link.multiplier : quantity
}

/** The stock-history note on the source's row, naming the variant that moved it. */
export function sharedStockNote(
  note: string | null | undefined,
  linkedTitle: string,
  multiplier: number,
): string {
  const via = `${linkedTitle}, ${multiplier} per unit`
  return note ? `${note} (via ${via})` : `Via ${via}`
}

export type StockLinkProblem =
  | 'self'
  | 'other_product'
  | 'source_is_linked'
  | 'variant_is_source'
  | 'bad_multiplier'
  | 'source_missing'

type LinkCandidate = {
  id: string
  productId: string
  stockSourceVariantId: string | null
}

/**
 * Why a link cannot be saved, or null when it can. `variant` is the one being linked, `source`
 * the one it would take stock from, `linkedToVariant` how many variants already take stock from
 * `variant` (it cannot become linked while it is someone's source: one level only).
 */
export function stockLinkProblem(input: {
  variant: LinkCandidate
  source: LinkCandidate | null
  multiplier: number
  linkedToVariant: number
}): StockLinkProblem | null {
  const { variant, source, multiplier } = input
  if (!source) return 'source_missing'
  if (source.id === variant.id) return 'self'
  if (source.productId !== variant.productId) return 'other_product'
  if (source.stockSourceVariantId) return 'source_is_linked'
  if (input.linkedToVariant > 0) return 'variant_is_source'
  if (!Number.isInteger(multiplier) || multiplier < 1 || multiplier > STOCK_MULTIPLIER_MAX) {
    return 'bad_multiplier'
  }
  return null
}
