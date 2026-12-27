import { businessGstQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import LocationsSettings from '@/components/settings/locations/locations-settings'

/** Settings › Locations & warehouses: the Next page's LocationsSettings, unchanged. */
export default function LocationsRoutePage() {
  // Hooks
  const { data: view } = useSuspenseQuery(businessGstQuery())

  // Render logic
  return <LocationsSettings view={view} />
}
