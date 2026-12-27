import { useOpenedSearch } from '@spa/lib/use-opened-search'
import DiscountForm from '@/components/discounts/discount-form'

/** Create discount; `?segment=` (a segment's "Create discount") starts it for that segment. */
export default function DiscountNewPage() {
  // Hooks
  const { segment } = useOpenedSearch()

  // Render logic
  return <DiscountForm discount={null} segmentId={typeof segment === 'string' ? segment : null} />
}
