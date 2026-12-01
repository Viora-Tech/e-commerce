import type { Metadata } from 'next'
import BillingProfilePage from '@/components/billing/billing-profile-page'
import { billingPageContent } from '@/data/billing-page'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'

export async function generateMetadata(): Promise<Metadata> {
  const copy = await getCopy(billingPageContent)
  return { title: copy.profile.title }
}

/** Settings › Billing › Billing profile: how renewals are paid, where bills go, the currency. */
export default async function Page() {
  const context = await serverContext()
  const [view, autopay] = await Promise.all([
    call(appRouter.billing.view, undefined, { context }),
    call(appRouter.billing.autopay, undefined, { context }),
  ])
  return (
    <BillingProfilePage
      autopay={autopay}
      billingReady={view.billingReady}
      invoiceEmail={view.invoiceEmail}
    />
  )
}
