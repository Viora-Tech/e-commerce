import { shippingZoneQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ZoneForm from '@/components/shipping-zones/zone-form'
import NotFoundPage from '../not-found-page'

/** One shipping zone: the Next page's ZoneForm, unchanged. */
export default function ShippingZoneRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/shipping/zones/$id/' })
  const { data: zone } = useSuspenseQuery(shippingZoneQuery(id))

  // Early returns
  if (!zone) return <NotFoundPage />

  // Render logic
  return <ZoneForm key={new Date(zone.updatedAt).toISOString()} zone={zone} />
}
