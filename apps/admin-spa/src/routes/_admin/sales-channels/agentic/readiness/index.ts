import { readinessQuery } from '@spa/lib/sales-channels-queries'
import ReadinessRoutePage from '@spa/pages/sales-channels-area/readiness-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/agentic/readiness/loading'

export const Route = createFileRoute('/_admin/sales-channels/agentic/readiness/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(readinessQuery())),
  head: () => ({ meta: [{ title: 'Catalog readiness' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ReadinessRoutePage,
})
