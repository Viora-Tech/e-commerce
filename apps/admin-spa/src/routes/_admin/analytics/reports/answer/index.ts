import { answerReportQuery, savedId } from '@spa/lib/analytics-queries'
import AnswerReportPage from '@spa/pages/analytics-area/answer-report-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/reports/answer/loading'

/** An AI answer's table as a report (#102): a saved snapshot (`?saved=`), or the one just handed over. */
export const Route = createFileRoute('/_admin/analytics/reports/answer/')({
  validateSearch: (s: Record<string, unknown>) => ({ saved: savedId(s.saved) }),
  loaderDeps: ({ search }) => ({ saved: search.saved }),
  loader: ({ context, deps }) =>
    storeGuard(() => context.queryClient.ensureQueryData(answerReportQuery(deps.saved))),
  head: () => ({ meta: [{ title: 'AI answer' }] }),
  pendingComponent: Pending,
  component: AnswerReportPage,
})
