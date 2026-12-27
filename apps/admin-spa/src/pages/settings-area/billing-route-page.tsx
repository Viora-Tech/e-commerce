import { billingQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import BillingPage from '@/components/billing/billing-page'

/** Settings › Billing: the current billing cycle, then every past bill. */
export default function BillingRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(billingQuery())

  // Render logic
  return <BillingPage {...data} />
}
