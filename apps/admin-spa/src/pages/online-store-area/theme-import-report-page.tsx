import { Palette } from '@commerce/ui/icons'
import { themeImportQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import SectionEmpty from '@/components/layout/section-empty'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ImportReportView from '@/components/themes/import-report-view'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { didFail } from '@/lib/load-failure'

/** A theme's import report: the Next page's ImportReportView, unchanged. */
export default function ThemeImportReportPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/online-store/themes/$id/import/' })
  const { report: copy } = useCopy(themeImportContent)
  const { data } = useSuspenseQuery(themeImportQuery(id))

  // Early returns
  const { found, theme } = data
  if (didFail(found)) return <ServerLoadFailed failed={found.failed} heading={copy.loadFailed} />
  if (didFail(theme)) return <ServerLoadFailed failed={theme.failed} heading={copy.loadFailed} />
  if (!found || !theme) {
    return <SectionEmpty {...themesContent.unavailable} body={copy.notFound} icon={Palette} />
  }

  // Render logic
  return (
    <ImportReportView
      copy={copy}
      theme={theme}
      fileName={found.fileName}
      report={found.report}
      origin={data.origin}
    />
  )
}
