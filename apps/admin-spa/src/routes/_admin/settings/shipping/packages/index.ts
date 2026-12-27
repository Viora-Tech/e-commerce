import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/shipping/packages/loading'
import PackagesPage from '@/components/shipping-packages/packages-page'

export const Route = createFileRoute('/_admin/settings/shipping/packages/')({
  head: () => ({ meta: [{ title: 'Packages' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(PackagesPage),
})
