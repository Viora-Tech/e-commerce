'use client'

import SimpleCourierOverview from '@/components/apps/shared/simple-courier-overview'

/** `/apps/dtdc`: the shared courier Overview (Delhivery's layout), like every delivery app. */
export default function OverviewPage() {
  return <SimpleCourierOverview provider="dtdc" name="DTDC" rechargeUrl="https://www.dtdc.in/" />
}
