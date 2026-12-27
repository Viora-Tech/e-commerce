import { billingQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import BillingCyclePage from '@/components/billing/billing-cycle-page'

/** Settings › Billing › Current billing cycle: the running total and its breakdown. */
export default function BillingCycleRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(billingQuery())

  // Render logic
  return <BillingCyclePage {...data} />
}
