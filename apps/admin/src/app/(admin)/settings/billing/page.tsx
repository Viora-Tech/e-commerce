import type { Metadata } from 'next'
import BillingPage from '@/components/billing/billing-page'
import { billingPageContent } from '@/data/billing-page'
import { getCopy } from '@/lib/copy-server'
import { loadBilling } from './load'

export async function generateMetadata(): Promise<Metadata> {
  const copy = await getCopy(billingPageContent)
  return { title: copy.title }
}

/** Settings › Billing, as Shopify's: the current billing cycle, then every past bill. */
export default async function Page() {
  const data = await loadBilling()
  return <BillingPage {...data} />
}
