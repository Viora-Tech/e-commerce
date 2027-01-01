'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'

/** `/apps/bluedart`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  return (
    <SimpleCourierOverview
      provider="bluedart"
      name="Blue Dart"
      rechargeUrl="https://www.bluedart.com/"
      pickupKey="originArea"
    />
  )
}
