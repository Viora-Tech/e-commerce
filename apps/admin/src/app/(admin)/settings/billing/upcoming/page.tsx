import type { Metadata } from 'next'
import BillingCyclePage from '@/components/billing/billing-cycle-page'
import { billingPageContent } from '@/data/billing-page'
import { getCopy } from '@/lib/copy-server'
import { loadBilling } from '../load'

export async function generateMetadata(): Promise<Metadata> {
  const copy = await getCopy(billingPageContent)
  return { title: copy.cycle.heading }
}

/** Settings › Billing › Current billing cycle: the running total and its breakdown. */
export default async function Page() {
  const data = await loadBilling()
  return <BillingCyclePage {...data} />
}
