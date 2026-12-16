'use client'

import { LIT_PICKER } from '../blocks-kit/product-page-styles'
import ProductVariantPicker from '../product-variant-picker'
import { useProductScope } from './blocks-product-scope'

/** The picker's lit look: soft pills, and round pictures where every value has its own. */
export default function BlocksPdpPickerLit() {
  // Hooks
  const { product, variant, pick } = useProductScope()

  // Early returns
  if (!product || product.options.length === 0 || product.variants.length < 2) return null

  return (
    <div className={`w-full ${LIT_PICKER}`} data-slot="variant-picker">
      <ProductVariantPicker product={product} variant={variant} onPick={pick} />
    </div>
  )
}
