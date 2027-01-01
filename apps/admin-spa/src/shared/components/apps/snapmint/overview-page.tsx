'use client'

import LenderOverviewPage from '@/components/apps/shared/lender-overview-page'
import { snapmintAppContent } from '@/data/snapmint'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/snapmint`: Snapmint's Overview in the shared lender layout (`lender-overview-page.tsx`). */
export default function OverviewPage() {
  // Hooks
  const { overview, connect } = useCopy(snapmintAppContent)

  // Render logic
  const stepTitles = {
    one: connect.steps.one.title,
    two: connect.steps.two.title,
    three: connect.steps.three.title,
  }

  return <LenderOverviewPage providerId="snapmint" copy={overview} stepTitles={stepTitles} />
}
