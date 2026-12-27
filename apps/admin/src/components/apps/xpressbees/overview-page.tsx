'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'
import { xpressbeesAppContent } from '@/data/xpressbees'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/xpressbees`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(xpressbeesAppContent.overview)

  return (
    <SimpleCourierOverview
      provider="xpressbees"
      name="Xpressbees"
      rechargeUrl="https://shipment.xpressbees.com/"
      accountKey="email"
      pickupKey="warehouseName"
      webhook={copy}
    />
  )
}
