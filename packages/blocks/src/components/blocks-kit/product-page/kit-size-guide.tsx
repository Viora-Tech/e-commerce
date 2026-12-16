import type { SizeGuideRow } from '../../../product-data'
import ProductSizeGuide from '../../sections/zero-drift/product-size-guide'
import { MEASURES } from '../product-page-styles'

type KitSizeGuideProps = {
  id: string
  heading: string
  note: string
  sizes: SizeGuideRow[]
  labels: { measure: string; unit: string; dims: string; tags: string; weight: string }
}

/** One card per size, and a slider that marks the size nearest the shopper's measurement. */
export default function KitSizeGuide({ id, heading, note, sizes, labels }: KitSizeGuideProps) {
  return (
    <div className={MEASURES}>
      <ProductSizeGuide id={id} heading={heading} note={note} sizes={sizes} labels={labels} />
    </div>
  )
}
