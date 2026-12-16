import ProductSizeTable from '../../sections/zero-drift/product-size-table'
import { MEASURES } from '../product-page-styles'

type KitSizeTableProps = {
  heading: string
  regionLabel: string
  note: string
  showUnits: boolean
  head: string[]
  rows: string[][]
}

/** The product's measurements as a table, with mm, cm and inch buttons when it has lengths. */
export default function KitSizeTable(props: KitSizeTableProps) {
  return (
    <div className={MEASURES}>
      <ProductSizeTable {...props} />
    </div>
  )
}
