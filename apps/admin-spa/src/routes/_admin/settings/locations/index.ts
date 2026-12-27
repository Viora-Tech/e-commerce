import { businessGstQuery } from '@spa/lib/settings-queries'
import LocationsRoutePage from '@spa/pages/settings-area/locations-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/locations/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(businessGstQuery())),
  head: () => ({ meta: [{ title: 'Locations & warehouses' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(LocationsRoutePage),
})
