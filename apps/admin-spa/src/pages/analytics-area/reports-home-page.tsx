import { reportsQuery } from '@spa/lib/analytics-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ReportsHome from '@/components/analytics/reports-home'

/** Reports: the Next page's ReportsHome, unchanged. */
export default function ReportsHomePage() {
  // Hooks
  const { data } = useSuspenseQuery(reportsQuery())

  // Render logic
  return <ReportsHome reports={data.reports} saved={data.saved} />
}
