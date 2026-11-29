/** SOURCE OF TRUTH: Social posting's sold-out and postable rules — WHAT: pure checks on a product's status, pictures and stock / WHY: shared by post creation, the last-moment publish check and their tests */
import type { SocialMessageCode } from './copy'

export type StockVariant = {
  trackInventory: boolean
  /** On hand minus reserved, over every location. */
  available: number
  hiddenOnStore: boolean
  /** `variant.preorder_override.enabled === false` turns pre-order off for this variant. */
  preorderOff: boolean
}

export type PostableProduct = {
  status: 'draft' | 'active' | 'archived'
  /** Pre-order on the product itself or through a pre-order campaign. */
  preorder: boolean
  imageCount: number
  variants: StockVariant[]
}

/** Sold out: no variant a shopper can buy now (stock above 0, untracked, or on pre-order). */
export function isSoldOut(p: Pick<PostableProduct, 'preorder' | 'variants'>): boolean {
  const live = p.variants.filter((v) => !v.hiddenOnStore)
  return !live.some((v) => !v.trackInventory || v.available > 0 || (p.preorder && !v.preorderOff))
}

/** Why the product cannot be posted, or null when it can. */
export function unpostableReason(
  p: PostableProduct | null,
  opts: { skipSoldOut?: boolean } = {},
): SocialMessageCode | null {
  if (p?.status !== 'active') return 'product_gone'
  if (p.imageCount === 0) return 'no_image'
  if ((opts.skipSoldOut ?? true) && isSoldOut(p)) return 'sold_out'
  return null
}
