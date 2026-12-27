import { storeHealthQuery } from '@spa/lib/settings-queries'
import StoreHealthRoutePage from '@spa/pages/settings-area/store-health-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/store-health/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(storeHealthQuery())),
  head: () => ({ meta: [{ title: 'Store health' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(StoreHealthRoutePage),
})
