import { queryReportQuery } from '@spa/lib/analytics-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import QueryReportView from '@/components/analytics/query/query-report-view'

/** Custom query: the Next page's QueryReportView, unchanged. */
export default function QueryReportPage() {
  // Hooks
  const search = useSearch({ from: '/_admin/analytics/reports/query/' })
  const { data } = useSuspenseQuery(queryReportQuery(search))

  // Render logic
  return (
    <QueryReportView
      key={data.key}
      initialSource={data.source}
      initial={data.initial}
      saved={data.saved}
      ai={data.ai}
    />
  )
}
