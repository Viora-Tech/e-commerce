/** SOURCE OF TRUTH: the product as the tier cards need it — WHAT: options, variants with their price and how many can be bought, from the product page's own product; null when nothing on it can take a tier / WHY: a drop not out yet, a product not sold in this market and a pre-order keep the plain buy button (a pre-order has its own price, date and limits) */
import { variantOnPreorder } from '../../preorder-state'
import type { ProductDetail } from '../../types'
import { quantityCap } from '../product-quantity'
import type { BreakProduct } from './break-types'

const notYet = (at: string | null | undefined) => Boolean(at && Date.parse(at) > Date.now())

export function breakProduct(
  product: ProductDetail,
  /** An imported theme's number for a variant, to match its form. */
  numericId?: (variantId: string) => string | number,
): BreakProduct | null {
  if (product.notSoldHere || notYet(product.launchAt)) return null
  const variants = product.variants.map((v) => ({
    id: v.id,
    numericId: numericId ? String(numericId(v.id)) : undefined,
    title: v.title,
    pricePaise: v.pricePaise ?? 0,
    cap: quantityCap(v, false) ?? null,
    purchasable: v.purchasable && v.pricePaise != null && !variantOnPreorder(product, v),
    optionValueIds: v.optionValueIds,
  }))
  if (!variants.some((v) => v.purchasable)) return null
  return {
    id: product.id,
    title: product.title,
    // The variant the page opens on.
    firstVariantId: (product.variants.find((v) => v.purchasable) ?? product.variants[0])?.id,
    options: product.options,
    variants,
  }
}
