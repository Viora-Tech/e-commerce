'use client'

import CourierPickupLocationsPage from '@/components/apps/shared/courier-pickup-locations-page'
import { rapidshypAppContent } from '@/data/rapidshyp'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/rapidshyp/pickup-locations`: where RapidShyp collects this store's parcels. */
export default function PickupLocationsPage() {
  // Hooks
  const copy = useCopy(rapidshypAppContent)

  return (
    <CourierPickupLocationsPage
      provider="rapidshyp"
      copy={copy.pickupLocationsPage}
      defaultLabel={copy.overview.pickup.default}
    />
  )
}
