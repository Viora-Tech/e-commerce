import { shippingProfileQuery } from '@spa/lib/settings-queries'
import ShippingProfileRoutePage from '@spa/pages/settings-area/shipping-profile-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/shipping/profiles/loading'

export const Route = createFileRoute('/_admin/settings/shipping/profiles/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(shippingProfileQuery(params.id))
      if (!data.profile) throw notFound()
      return data
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.profile?.name || 'Shipping profile' }],
  }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(ShippingProfileRoutePage),
})
