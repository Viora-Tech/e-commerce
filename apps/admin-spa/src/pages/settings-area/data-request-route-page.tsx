import { useParams } from '@tanstack/react-router'
import DataRequestDetail from '@/components/privacy/data-request-detail'

/** Settings › Privacy › Data requests › one request. */
export default function DataRequestRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/privacy/requests/$id/' })

  // Render logic
  return <DataRequestDetail id={id} />
}
