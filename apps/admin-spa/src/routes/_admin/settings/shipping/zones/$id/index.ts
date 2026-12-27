import { shippingZoneQuery } from '@spa/lib/settings-queries'
import ShippingZoneRoutePage from '@spa/pages/settings-area/shipping-zone-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/shipping/zones/loading'

export const Route = createFileRoute('/_admin/settings/shipping/zones/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const zone = await context.queryClient.ensureQueryData(shippingZoneQuery(params.id))
      if (!zone) throw notFound()
      return zone
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.name || 'Shipping zone' }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(ShippingZoneRoutePage),
})
