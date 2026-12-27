import ShippingZoneNewPage from '@spa/pages/settings-area/shipping-zone-new-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/shipping/zones/loading'

export const Route = createFileRoute('/_admin/settings/shipping/zones/new/')({
  head: () => ({ meta: [{ title: 'Create shipping zone' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ShippingZoneNewPage),
})
