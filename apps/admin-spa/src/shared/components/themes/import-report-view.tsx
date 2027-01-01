import type { ImportReport } from '@commerce/core/theme-import'
import { Eye, Palette } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import ImportReportPages from '@/components/themes/import-report-pages'
import ImportReportSections from '@/components/themes/import-report-sections'
import ImportReportSummary from '@/components/themes/import-report-summary'
import ImportReportSwaps from '@/components/themes/import-report-swaps'
import ImportReportTodo from '@/components/themes/import-report-todo'
import { previewUrl } from '@/components/themes/theme-types'
import type { themeImportContent } from '@/data/theme-import'
import { routes } from '@/lib/routes'

type ImportReportViewProps = {
  copy: (typeof themeImportContent)['report']
  theme: { id: string; name: string; previewToken: string }
  /** The Shopify theme file it came from. */
  fileName: string
  report: ImportReport
  /** The store's public origin, for the preview link. */
  origin: string
}

/**
 * Online Store › Themes › <theme> › Import report: what happened to each part of a Shopify
 * theme. Shared by the Next page and the SPA route.
 */
export default function ImportReportView({
  copy,
  theme,
  fileName,
  report,
  origin,
}: ImportReportViewProps) {
  // Render logic
  return (
    <PageBody>
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle(theme.name, fileName)}
        back={{ label: copy.back, href: routes.onlineStore.themes() }}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={
                <a href={previewUrl(origin, theme.previewToken)} target="_blank" rel="noreferrer" />
              }
            >
              <Eye aria-hidden="true" />
              {copy.preview}
            </Button>
            <Button
              nativeButton={false}
              render={<Link href={routes.onlineStore.themeEditor(theme.id)} />}
            >
              <Palette aria-hidden="true" />
              {copy.customize}
            </Button>
          </>
        }
      />
      <p className="max-w-3xl text-body text-muted-foreground">{copy.intro}</p>
      <ImportReportSummary copy={copy} imported={report.imported} all={report.all} />
      <ImportReportTodo copy={copy} report={report} />
      <ImportReportSwaps copy={copy} swaps={report.swaps} />
      <ImportReportSections copy={copy} sections={report.sections} />
      <ImportReportPages copy={copy} templates={report.templates} />
    </PageBody>
  )
}
