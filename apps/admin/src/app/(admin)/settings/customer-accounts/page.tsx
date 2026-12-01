import type { Metadata } from 'next'
import CustomerAccountsSettings from '@/components/settings/customer-accounts-settings'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Customer accounts' }

export default async function Page() {
  return <CustomerAccountsSettings accountUrl={`${await storefrontOrigin()}/account`} />
}
