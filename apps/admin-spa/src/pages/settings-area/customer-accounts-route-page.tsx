import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import CustomerAccountsSettings from '@/components/settings/customer-accounts-settings'

/** Settings › Customer accounts, with the shop's account address. */
export default function CustomerAccountsRoutePage() {
  // Hooks
  const { data: shell } = useSuspenseQuery(shellQuery())

  // Render logic
  return <CustomerAccountsSettings accountUrl={`${shell.storefrontUrl}/account`} />
}
