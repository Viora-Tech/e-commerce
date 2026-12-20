import { KitProductScope } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { compactProduct } from '../../image-variants'
import { asSlot } from '../../slot-types'
import type { ProductDetail } from '../../types'
import BlocksCardHint from '../blocks-theme/blocks-card-hint'
import type { ProductNotify } from '../blocks-theme/blocks-product-scope'

/** A product as its own page knows it, and the Back in stock app's settings when they cover it. */
export type ChosenProduct = {
  product: ProductDetail
  notify?: Omit<ProductNotify, 'Form'> | null | undefined
}

export type KitProductProps = {
  id?: string | undefined
  /** The product's blocks: gallery, title, price, picker, buy buttons, and any group or text. */
  content: unknown
  /** The chosen product, found when the page resolves. */
  resolved?: ChosenProduct | null | undefined
  /** The storefront's Back in stock form, for a sold out product's Buy buttons. */
  NotifyMe?: ProductNotify['Form'] | undefined
  editing?: boolean | undefined
}

/**
 * One chosen product on any page, sold there: the same product blocks as the product page's
 * Product information section (gallery, variant picker, quantity, Add to cart), reading this
 * product instead of the page's. Draws nothing on the live site without a product.
 */
export default function KitProduct({
  id,
  content,
  resolved,
  NotifyMe,
  editing = false,
}: KitProductProps) {
  // Early returns
  if (!resolved && !editing) return null

  // Render logic
  const Content = asSlot(content)
  // The browser needs none of the long description or product fields for these blocks.
  const product = resolved
    ? compactProduct({ ...resolved.product, description: null, fields: undefined })
    : null

  return (
    <div data-block-id={id} data-slot="kit-product" className="min-w-0">
      {product ? null : <BlocksCardHint text={copy.product.hint} />}
      <KitProductScope
        product={product}
        editing={editing}
        notify={resolved?.notify}
        NotifyMe={NotifyMe}
      >
        <Content
          className="flex min-w-0 flex-col [&_[data-block-id^=BlocksVariantPicker]:empty]:hidden!"
          minEmptyHeight={96}
        />
      </KitProductScope>
    </div>
  )
}
