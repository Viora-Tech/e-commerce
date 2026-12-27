import { controlsQuery } from '@spa/lib/sales-channels-queries'
import ControlsRoutePage from '@spa/pages/sales-channels-area/controls-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/agentic/controls/loading'

export const Route = createFileRoute('/_admin/sales-channels/agentic/controls/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(controlsQuery())),
  head: () => ({ meta: [{ title: 'Agent controls' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ControlsRoutePage,
})
