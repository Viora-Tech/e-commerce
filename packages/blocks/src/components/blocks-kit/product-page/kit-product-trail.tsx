import type { ProductDetail } from '../../../types'
import Breadcrumbs from '../../breadcrumbs'

type KitProductTrailProps = {
  product: ProductDetail
  /** The collection the product is filed under, linked; else its type, as a plain word. */
  collection?: ProductDetail['collection']
}

/** Home, the product's collection and its name, over the page. */
export default function KitProductTrail({ product, collection }: KitProductTrailProps) {
  // Render logic
  const middle = collection
    ? [{ label: collection.title, href: collection.url }]
    : product.productType
      ? [{ label: product.productType }]
      : []

  return (
    <div className="w-full [&_.breadcrumbs]:m-0! [&_.breadcrumbs]:p-0! [&_ol]:text-[0.8125rem]!">
      <Breadcrumbs items={[...middle, { label: product.title }]} />
    </div>
  )
}
