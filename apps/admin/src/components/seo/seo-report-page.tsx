'use client'

import type { SeoReport } from '@commerce/core'
import { InfoIcon } from '@commerce/ui/icons'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import { seoReportContent } from '@/data/seo-report'
import { useCopy } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import SeoFixCard, { type SeoFixField } from './seo-fix-card'
import SeoIssuesCard from './seo-issues-card'
import SeoReportTiles from './seo-report-tiles'
import SeoTabs from './seo-tabs'

type SeoReportPageProps = {
  report: SeoReport
  aiBulk: boolean
}

/** Most products one Write with AI run takes (the API's BULK_MAX). */
const AI_RUN_MAX = 200

/**
 * Online store → SEO, laid out as Booster SEO's report: what was checked, the summary tiles (score,
 * issues by impact and by area), "Fix with AI" for what AI can write, then the issues table.
 */
export default function SeoReportPage({ report, aiBulk }: SeoReportPageProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(seoReportContent)

  // Event handlers
  const handleFix = (field: SeoFixField) => {
    const ids = report.fixable[field].slice(0, AI_RUN_MAX)
    router.push(routes.products.bulkWrite({ ids, fields: [field], from: 'seo' }))
  }

  return (
    <PageBody>
      <PageHeader title={copy.title} subtitle={copy.subtitle} />
      <SeoTabs value="report" />
      <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <InfoIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {copy.score.checked(report.checked.product, report.checked.collection, report.checked.page)}
      </p>
      <SeoReportTiles report={report} />
      <SeoFixCard fixable={report.fixable} aiOn={aiBulk} max={AI_RUN_MAX} onFix={handleFix} />
      <SeoIssuesCard issues={report.issues} />
    </PageBody>
  )
}
