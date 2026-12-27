import { seoReportQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import SeoReportPage from '@/components/seo/seo-report-page'
import ServerLoadFailed from '@/components/states/server-load-failed'
import { seoReportContent } from '@/data/seo-report'
import { useCopy } from '@/hooks/use-copy'
import { didFail } from '@/lib/load-failure'

/** SEO: the Next page's SeoReportPage, unchanged. */
export default function SeoReportRoutePage() {
  // Hooks
  const copy = useCopy(seoReportContent)
  const { data } = useSuspenseQuery(seoReportQuery())

  // Early returns
  if (didFail(data.report)) {
    return <ServerLoadFailed failed={data.report.failed} heading={copy.loadFailed} />
  }

  // Render logic
  return <SeoReportPage report={data.report} aiBulk={data.aiBulk} />
}
