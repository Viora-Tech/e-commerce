import { planQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ChangePlanPage from '@/components/billing/change-plan-page'

/** Settings › Plan › Change plan: the plans as a page (Figma 931:10521). */
export default function ChangePlanRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(planQuery())

  // Render logic
  return <ChangePlanPage view={data.view} boughtApps={data.boughtApps} />
}
