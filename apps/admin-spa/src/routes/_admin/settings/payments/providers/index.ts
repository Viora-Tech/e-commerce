import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import AddProviderPage from '@/components/payments/add-provider-page'

export const Route = createFileRoute('/_admin/settings/payments/providers/')({
  head: () => ({ meta: [{ title: 'Payment providers' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(AddProviderPage),
})
