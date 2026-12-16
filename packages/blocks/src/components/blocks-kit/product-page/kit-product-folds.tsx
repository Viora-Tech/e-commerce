import type { ReactNode } from 'react'
import type { ProductDetail } from '../../../types'
import ProductAccordions, { type PolicyPanel } from '../../product-accordions'
import { LIT_FOLDS } from '../product-page-styles'

export type KitProductFoldsProps = {
  rows: { title: string; field: string; text: ReactNode }[]
  fields: ProductDetail['fields']
  /** `field | Label` per line: the table of a Specification row with no written details. */
  specLines: string
  /** Shipping and Returns from the store's published policies; none when they are off. */
  policies: PolicyPanel[]
}

/**
 * Rows that open: each shows the product's own field when it has one, else the words written
 * here, else it is left out. The store's policies follow.
 */
export default function KitProductFolds({
  rows,
  fields,
  specLines,
  policies,
}: KitProductFoldsProps) {
  // Render logic
  const items = rows.map((r) => ({ title: r.title, metafieldKey: r.field, body: r.text }))

  return (
    <div className={`w-full empty:hidden ${LIT_FOLDS}`}>
      <ProductAccordions
        items={items}
        fields={fields}
        specTableRows={specLines}
        policyPanels={policies}
      />
    </div>
  )
}
