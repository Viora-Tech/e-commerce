import { findReport } from '@commerce/api/reports'
import { reportQuery } from '@spa/lib/analytics-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ReportView from '@/components/analytics/report-view'
import { parseRange } from '@/lib/analytics-range'
import NotFoundPage from '../not-found-page'

/** One report: the Next page's ReportView, unchanged; the range picker keeps the address. */
export default function ReportPage() {
  // Hooks
  const { slug } = useParams({ from: '/_admin/analytics/reports/$slug/' })
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(reportQuery(slug, parseRange(search)))

  // Helpers
  const range = parseRange(search)
  const report = findReport(slug)

  // Early returns
  if (!report?.available) return <NotFoundPage />

  // Render logic
  return <ReportView report={report} initialRange={range} initial={data} />
}
