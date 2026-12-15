'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import BlocksCardHint from './blocks-card-hint'
import { useProductScope } from './blocks-product-scope'

/**
 * The editor's line for a product block with no product to show: open a product page. Inside a
 * Product block it says nothing, for the Product block itself asks for its product, once.
 */
export default function BlocksNoProductHint() {
  // Hooks
  const { chosen } = useProductScope()

  // Early returns
  if (chosen) return null

  // Render logic
  return <BlocksCardHint text={copy.hints.noProduct} />
}
