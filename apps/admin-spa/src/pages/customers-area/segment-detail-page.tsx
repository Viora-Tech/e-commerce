import { segmentQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import SegmentForm from '@/components/customers/segment-form'
import NotFoundPage from '../not-found-page'

/** One segment: the Next page's SegmentForm, unchanged. */
export default function SegmentDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/customers/segments/$id/' })
  const { data: segment } = useSuspenseQuery(segmentQuery(id))

  // Early returns
  if (!segment) return <NotFoundPage />

  // Render logic
  return (
    <SegmentForm
      key={segment.id}
      id={segment.id}
      initialName={segment.name}
      initialRules={segment.rules}
    />
  )
}
