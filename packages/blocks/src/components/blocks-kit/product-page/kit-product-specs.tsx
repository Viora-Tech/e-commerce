import type { ProductDetail } from '../../../types'
import ProductSpecGrid from '../../product-spec-grid'
import { LIT_SPECS } from '../product-page-styles'

export type KitProductSpecsProps = {
  fields: ProductDetail['fields']
  /** `Label | field | icon` per line, `## Group` for a small title over the next ones. */
  lines: string
}

/** The product's main details (its own fields) as small tiles; one it does not have is left out. */
export default function KitProductSpecs({ fields, lines }: KitProductSpecsProps) {
  return (
    <div className={`w-full empty:hidden ${LIT_SPECS}`}>
      <ProductSpecGrid fields={fields} spec={lines} />
    </div>
  )
}
