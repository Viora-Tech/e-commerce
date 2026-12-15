'use client'

import BlocksNoProductHint from './blocks-no-product-hint'
import { TITLE_SIZE } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'
import { BK } from './blocks-theme-styles'

type BlocksPdpTitleProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  size?: keyof typeof TITLE_SIZE | undefined
  showVendor?: boolean | undefined
  /** `h2` where the page's main heading is something else (a product on the home page). */
  level?: 'h1' | 'h2' | undefined
  editing?: boolean | undefined
}

/** The product's name, the page's one main heading, with its brand above when asked. */
export default function BlocksPdpTitle({
  blockId,
  size = 'medium',
  showVendor = false,
  level: Tag = 'h1',
  editing = false,
}: BlocksPdpTitleProps) {
  // Hooks
  const { product } = useProductScope()

  // Early returns
  if (!product) return editing ? <BlocksNoProductHint /> : null

  return (
    <div data-block-id={blockId} className="flex flex-col gap-1">
      {showVendor && product.vendor ? (
        <p className={`m-0 text-sm ${BK.muted}`}>{product.vendor}</p>
      ) : null}
      <Tag className={`${BK.heading} ${TITLE_SIZE[size] ?? TITLE_SIZE.medium} leading-tight`}>
        {product.title}
      </Tag>
    </div>
  )
}
