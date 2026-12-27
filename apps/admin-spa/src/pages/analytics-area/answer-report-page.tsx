import { answerReportQuery } from '@spa/lib/analytics-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import AnswerReportView from '@/components/analytics/answer-report-view'

/** An AI answer as a report: the Next page's AnswerReportView, unchanged. */
export default function AnswerReportPage() {
  // Hooks
  const { saved: savedId } = useSearch({ from: '/_admin/analytics/reports/answer/' })
  const { data: saved } = useSuspenseQuery(answerReportQuery(savedId))

  // Render logic
  return <AnswerReportView key={saved?.id ?? 'new'} saved={saved} />
}
