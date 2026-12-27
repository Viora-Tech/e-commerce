import { discountDetailQuery } from '@spa/lib/discounts-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import DiscountForm from '@/components/discounts/discount-form'
import NotFoundPage from '../not-found-page'

/** One discount: the Next page's DiscountForm, unchanged. */
export default function DiscountDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/discounts/$id/' })
  const { data: discount } = useSuspenseQuery(discountDetailQuery(id))

  // Early returns
  if (!discount) return <NotFoundPage />

  // Render logic
  return <DiscountForm key={discount.id} discount={discount} />
}
