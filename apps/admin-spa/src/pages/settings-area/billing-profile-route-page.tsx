import { billingProfileQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import BillingProfilePage from '@/components/billing/billing-profile-page'

/** Settings › Billing › Billing profile: how renewals are paid, where bills go, the currency. */
export default function BillingProfileRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(billingProfileQuery())

  // Render logic
  return (
    <BillingProfilePage
      autopay={data.autopay}
      billingReady={data.view.billingReady}
      invoiceEmail={data.view.invoiceEmail}
    />
  )
}
