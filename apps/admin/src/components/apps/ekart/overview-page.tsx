'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'
import { ekartAppContent } from '@/data/ekart'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/ekart`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(ekartAppContent.overview)

  return (
    <SimpleCourierOverview
      provider="ekart"
      name="Ekart"
      rechargeUrl="https://app.elite.ekartlogistics.in/"
      accountKey="username"
      pickupKey="pickupAlias"
      webhook={copy}
    />
  )
}
