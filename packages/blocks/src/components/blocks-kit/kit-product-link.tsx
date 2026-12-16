'use client'

import BlocksButton, { type BlocksButtonProps } from '../blocks-theme/blocks-button'
import { useProductScope } from '../blocks-theme/blocks-product-scope'

export type KitProductLinkProps = Omit<BlocksButtonProps, 'href' | 'label'> & { label: string }

/** A button to the page of the Product around it; it follows whichever product is chosen. */
export default function KitProductLink(props: KitProductLinkProps) {
  // Hooks
  const { product } = useProductScope()

  // Early returns
  if (!product) return null

  return <BlocksButton {...props} href={`/products/${product.handle}`} />
}
