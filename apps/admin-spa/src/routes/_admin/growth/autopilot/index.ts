import { autopilotQuery } from '@spa/lib/growth-queries'
import AutopilotRoutePage from '@spa/pages/growth-area/autopilot-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/loading'

export const Route = createFileRoute('/_admin/growth/autopilot/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(autopilotQuery())),
  head: () => ({ meta: [{ title: 'Autopilot' }] }),
  pendingComponent: Pending,
  component: AutopilotRoutePage,
})
