import CustomerAccountsRoutePage from '@spa/pages/settings-area/customer-accounts-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/customer-accounts/loading'

export const Route = createFileRoute('/_admin/settings/customer-accounts/')({
  head: () => ({ meta: [{ title: 'Customer accounts' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(CustomerAccountsRoutePage),
})
