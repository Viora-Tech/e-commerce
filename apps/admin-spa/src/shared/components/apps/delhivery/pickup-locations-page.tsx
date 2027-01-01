'use client'

import CourierPickupLocationsPage from '@/components/apps/shared/courier-pickup-locations-page'
import { delhiveryAppContent } from '@/data/delhivery'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/delhivery/pickup-locations`: where Delhivery collects this store's parcels. */
export default function PickupLocationsPage() {
  // Hooks
  const copy = useCopy(delhiveryAppContent)

  return (
    <CourierPickupLocationsPage
      provider="delhivery"
      copy={copy.pickupLocationsPage}
      defaultLabel={copy.overview.pickup.default}
    />
  )
}
