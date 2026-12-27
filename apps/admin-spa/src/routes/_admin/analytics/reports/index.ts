import { reportsQuery } from '@spa/lib/analytics-queries'
import ReportsHomePage from '@spa/pages/analytics-area/reports-home-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/reports/loading'

export const Route = createFileRoute('/_admin/analytics/reports/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(reportsQuery())),
  head: () => ({ meta: [{ title: 'Reports' }] }),
  pendingComponent: Pending,
  component: ReportsHomePage,
})
