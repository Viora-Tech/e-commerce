import ProviderRoutePage from '@spa/pages/settings-area/provider-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/payments/providers/$id/')({
  head: () => ({ meta: [{ title: 'Payments' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ProviderRoutePage),
})
