import { findReport } from '@commerce/api/reports'
import { reportQuery } from '@spa/lib/analytics-queries'
import ReportPage from '@spa/pages/analytics-area/report-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/reports/[slug]/loading'
import Missing from '@/app/(admin)/not-found'
import { parseRange } from '@/lib/analytics-range'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/analytics/reports/$slug/')({
  // Read once for the address the page opened on; the range picker fetches its own rows.
  loader: ({ context, params, location }) =>
    storeGuard(async () => {
      if (!findReport(params.slug)?.available) throw notFound()
      const range = parseRange(location.search as SearchParams)
      return context.queryClient.ensureQueryData(reportQuery(params.slug, range))
    }),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Report' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ReportPage,
})
