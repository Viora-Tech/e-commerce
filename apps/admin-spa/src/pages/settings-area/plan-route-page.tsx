import { planQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PlanPage from '@/components/billing/plan-page'

/** Settings › Plan: your plan with this month's usage, and the apps that cost extra. */
export default function PlanRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(planQuery())

  // Render logic
  return <PlanPage view={data.view} apps={data.bought} />
}
