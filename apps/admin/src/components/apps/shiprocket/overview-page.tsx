'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'
import { shiprocketAppContent } from '@/data/shiprocket'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/shiprocket`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(shiprocketAppContent.overview)

  return (
    <SimpleCourierOverview
      provider="shiprocket"
      name="Shiprocket"
      rechargeUrl="https://app.shiprocket.in/"
      accountKey="email"
      pickupKey="pickupLocationName"
      webhook={copy}
    />
  )
}
