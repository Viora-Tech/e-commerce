import { abandonedDetailQuery } from '@spa/lib/orders-area-queries'
import NotFoundPage from '@spa/pages/not-found-page'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import AbandonedDetail from '@/components/abandoned/abandoned-detail'

/** One abandoned checkout. */
export default function AbandonedDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/abandoned-checkouts/$id' })
  const { data } = useSuspenseQuery(abandonedDetailQuery(id))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  return <AbandonedDetail checkout={data} />
}
