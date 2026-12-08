import type { ProductDetail } from '../types'

type Variant = ProductDetail['variants'][number]

/**
 * The most the quantity picker allows: the stock, or on a pre-order with a limit the stock plus
 * the room left (#939). Undefined: no cap.
 */
export function quantityCap(variant: Variant | undefined, isPreorder: boolean): number | undefined {
  if (!variant) return undefined
  if (isPreorder) {
    return variant.preorderRoom == null
      ? undefined
      : Math.max(1, variant.available + variant.preorderRoom)
  }
  return variant.available > 0 && variant.available < 999 ? variant.available : undefined
}

/** The quantity the shopper picked, never past this variant's cap (picked on another one). */
export function pickedQuantity(
  quantity: number,
  variant: Variant | undefined,
  isPreorder: boolean,
): number {
  return Math.min(quantity, quantityCap(variant, isPreorder) ?? quantity)
}
