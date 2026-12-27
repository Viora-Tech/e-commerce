import { businessGstQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import LocationDetail from '@/components/settings/locations/location-detail'
import NotFoundPage from '../not-found-page'

/** One location: the Next page's LocationDetail, unchanged. */
export default function LocationDetailRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/locations/$id/' })
  const { data: view } = useSuspenseQuery(businessGstQuery())

  // Helpers
  const location = view.locations.find((l) => l.id === id)

  // Early returns
  if (!location) return <NotFoundPage />

  // Render logic
  return <LocationDetail key={location.id} location={location} registrations={view.registrations} />
}
