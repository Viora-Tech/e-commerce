import { agenticQuery } from '@spa/lib/sales-channels-queries'
import AgenticRoutePage from '@spa/pages/sales-channels-area/agentic-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/agentic/loading'

export const Route = createFileRoute('/_admin/sales-channels/agentic/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(agenticQuery())),
  head: () => ({ meta: [{ title: 'Agentic sales' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: AgenticRoutePage,
})
