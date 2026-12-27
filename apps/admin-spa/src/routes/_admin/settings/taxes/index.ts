import { businessGstQuery } from '@spa/lib/settings-queries'
import TaxesRoutePage from '@spa/pages/settings-area/taxes-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/taxes/loading'

export const Route = createFileRoute('/_admin/settings/taxes/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(businessGstQuery())),
  head: () => ({ meta: [{ title: 'GST & invoices' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(TaxesRoutePage),
})
