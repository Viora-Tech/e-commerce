'use client'

import type { ReactNode } from 'react'
import { withImageVariants } from '../../image-variants'
import { useStoreActions } from '../../store-actions'
import type { ProductDetail } from '../../types'
import BlocksProductProvider from '../blocks-theme/blocks-product-provider'
import type { ProductNotify } from '../blocks-theme/blocks-product-scope'

type KitProductScopeProps = {
  /** Its images' variants may come as widths alone (`compactProduct`). */
  product: ProductDetail | null
  editing: boolean
  /** The Back in stock app's settings for this product, and the storefront's form for it. */
  notify?: Omit<ProductNotify, 'Form'> | null | undefined
  NotifyMe?: ProductNotify['Form'] | undefined
  children: ReactNode
}

/** A chosen product's own picked variant, quantity and picture, on the page's add to cart. */
export default function KitProductScope({
  product,
  editing,
  notify,
  NotifyMe,
  children,
}: KitProductScopeProps) {
  // Hooks
  const { addLine } = useStoreActions()

  return (
    <BlocksProductProvider
      product={product && withImageVariants(product)}
      addToCart={addLine}
      editing={editing}
      chosen
      rating={null}
      notify={notify && NotifyMe ? { ...notify, Form: NotifyMe } : undefined}
    >
      {children}
    </BlocksProductProvider>
  )
}
