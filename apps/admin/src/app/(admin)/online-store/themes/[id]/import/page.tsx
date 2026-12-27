import { Palette } from '@commerce/ui/icons'
import type { Metadata } from 'next'
import SectionEmpty from '@/components/layout/section-empty'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ImportReportView from '@/components/themes/import-report-view'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { didFail, orMissingOrFailed } from '@/lib/load-failure'
import { storefrontOrigin } from '@/lib/storefront-origin'

type Props = { params: Promise<{ id: string }> }

export const metadata: Metadata = { title: 'Import report' }

/** Online Store › Themes › <theme> › Import report: what happened to each part of a Shopify theme. */
export default async function Page({ params }: Props) {
  const { id } = await params
  const copy = (await getCopy(themeImportContent)).report
  const context = await serverContext()
  // NOT_FOUND (not imported, no such theme) or a malformed id: the page says "not imported".
  const [found, theme] = await Promise.all([
    call(appRouter.themes.import.report, { id }, { context }).catch(orMissingOrFailed),
    call(appRouter.themes.get, { id }, { context }).catch(orMissingOrFailed),
  ])
  if (didFail(found)) return <ServerLoadFailed failed={found.failed} heading={copy.loadFailed} />
  if (didFail(theme)) return <ServerLoadFailed failed={theme.failed} heading={copy.loadFailed} />
  if (!found || !theme) {
    return <SectionEmpty {...themesContent.unavailable} body={copy.notFound} icon={Palette} />
  }
  return (
    <ImportReportView
      copy={copy}
      theme={theme}
      fileName={found.fileName}
      report={found.report}
      origin={await storefrontOrigin()}
    />
  )
}
