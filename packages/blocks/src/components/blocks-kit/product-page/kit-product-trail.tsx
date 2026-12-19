import { kitProductContent } from '../../../data/kit-added/product'
import type { BlocksBrowseView, ProductDetail } from '../../../types'
import Breadcrumbs from '../../breadcrumbs'

type KitProductTrailProps = {
  product?: ProductDetail | undefined
  /** The collection the product is filed under, linked; else its type, as a plain word. */
  collection?: ProductDetail['collection']
  /** The collection page itself, when there is no product. */
  listing?: BlocksBrowseView | undefined
  /** A content page's or blog's own name, straight after Home. */
  page?: string | undefined
}

type Step = { label: string; href?: string | undefined }

/** Home, the product's collection and its name, over the page; on a collection page its own name. */
export default function KitProductTrail({
  product,
  collection,
  listing,
  page,
}: KitProductTrailProps) {
  // Render logic
  const middle: Step[] = page
    ? []
    : !product
      ? [{ label: kitProductContent.trail.collections, href: '/collections' }]
      : collection
        ? [{ label: collection.title, href: collection.url }]
        : product.productType
          ? [{ label: product.productType }]
          : []
  const name = page ?? product?.title ?? listing?.title ?? ''

  return (
    <div
      className={`w-full [&_.breadcrumbs]:m-0! [&_.breadcrumbs]:p-0! ${product ? '[&_ol]:text-[0.8125rem]!' : '[&_ol]:text-sm! [&_li]:min-w-0 [&_li]:wrap-anywhere'}`}
    >
      <Breadcrumbs items={[...middle, { label: name }]} />
    </div>
  )
}
