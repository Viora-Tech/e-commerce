import type { ProductDetail } from '../../types'

type Product = Pick<ProductDetail, 'options' | 'variants'>
type Variant = ProductDetail['variants'][number]

/** The value ids the variant holds, one per option, with `optionId`'s set to `valueId`. */
const withValue = (
  product: Product,
  variant: Variant | undefined,
  optionId: string,
  valueId: string,
) =>
  product.options.map((o) =>
    o.id === optionId
      ? valueId
      : (o.values.find((v) => variant?.optionValueIds.includes(v.id))?.id ?? ''),
  )

const holds = (variant: Variant, ids: string[]) =>
  ids.every((id) => !id || variant.optionValueIds.includes(id))

/**
 * The variant to show when the shopper picks `valueId` of `optionId`: the one with that value and
 * the other values kept, else any with that value (a purchasable one first). Pure.
 */
export function variantFor(
  product: Product,
  current: Variant | undefined,
  optionId: string,
  valueId: string,
): Variant | undefined {
  const ids = withValue(product, current, optionId, valueId)
  const exact = product.variants.find((v) => holds(v, ids))
  if (exact) return exact
  const any = product.variants.filter((v) => v.optionValueIds.includes(valueId))
  return any.find((v) => v.purchasable) ?? any[0]
}

/** Whether picking this value (the other values kept) lands on something that can be bought. */
export function valueBuyable(
  product: Product,
  current: Variant | undefined,
  optionId: string,
  valueId: string,
): boolean {
  const ids = withValue(product, current, optionId, valueId)
  return product.variants.some((v) => v.purchasable && holds(v, ids))
}

/** Whether an option is a colour (its values can be swatches). */
export const isColourOption = (name: string) => /^(colou?rs?|rang|shade)$/i.test(name.trim())
