import { queryReportQuery, savedId } from '@spa/lib/analytics-queries'
import QueryReportPage from '@spa/pages/analytics-area/query-report-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/reports/query/loading'

export const Route = createFileRoute('/_admin/analytics/reports/query/')({
  validateSearch: (s: Record<string, unknown>) => ({
    saved: savedId(s.saved),
    q: typeof s.q === 'string' ? s.q : undefined,
  }),
  loaderDeps: ({ search }) => ({ saved: search.saved, q: search.q }),
  loader: ({ context, deps }) =>
    storeGuard(() => context.queryClient.ensureQueryData(queryReportQuery(deps))),
  head: () => ({ meta: [{ title: 'Custom query' }] }),
  pendingComponent: Pending,
  component: QueryReportPage,
})
