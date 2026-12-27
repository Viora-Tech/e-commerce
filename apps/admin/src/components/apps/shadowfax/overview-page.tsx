'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'
import { shadowfaxAppContent } from '@/data/shadowfax'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/shadowfax`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(shadowfaxAppContent.overview)

  return (
    <SimpleCourierOverview
      provider="shadowfax"
      name="Shadowfax"
      rechargeUrl="https://www.shadowfax.in/"
      webhook={copy}
    />
  )
}
