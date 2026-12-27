import { businessGstQuery } from '@spa/lib/settings-queries'
import LocationDetailRoutePage from '@spa/pages/settings-area/location-detail-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/locations/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(businessGstQuery())
      if (!data.locations.some((l) => l.id === params.id)) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: 'Location' }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(LocationDetailRoutePage),
})
