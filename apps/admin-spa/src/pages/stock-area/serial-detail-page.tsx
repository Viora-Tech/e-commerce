import { serialQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import SerialUnitPage from '@/components/serials/serial-unit-page'
import NotFoundPage from '../not-found-page'

/** One serial unit: the Next page's SerialUnitPage, unchanged. */
export default function SerialDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/stock/serial-numbers/$id/' })
  const { data } = useSuspenseQuery(serialQuery(id))

  // Early returns
  if (!data.unit) return <NotFoundPage />

  // Render logic
  return <SerialUnitPage key={id} unit={data.unit} claims={data.claims} />
}
