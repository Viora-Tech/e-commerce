'use client'

import LenderOverviewPage from '@/components/apps/shared/lender-overview-page'
import { velocityAppContent } from '@/data/velocity'
import { useCopy } from '@/hooks/use-copy'

/** `/apps/velocity`: Velocity's Overview in the shared lender layout (`lender-overview-page.tsx`). */
export default function OverviewPage() {
  // Hooks
  const { overview, connect } = useCopy(velocityAppContent)

  // Render logic
  const stepTitles = {
    one: connect.steps.one.title,
    two: connect.steps.two.title,
    three: connect.steps.three.title,
  }

  return <LenderOverviewPage providerId="velocity" copy={overview} stepTitles={stepTitles} />
}
