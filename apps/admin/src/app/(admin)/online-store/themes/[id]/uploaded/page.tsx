import { Palette } from '@commerce/ui/icons'
import type { Metadata } from 'next'
import SectionEmpty from '@/components/layout/section-empty'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ThemeUploadedView from '@/components/themes/theme-uploaded-view'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { didFail, orMissingOrFailed } from '@/lib/load-failure'
import { storefrontOrigin } from '@/lib/storefront-origin'

type Props = { params: Promise<{ id: string }> }

export const metadata: Metadata = { title: themeImportContent.uploaded.title }

/** Online Store › Themes › <theme> › Theme uploaded: what this store still lacks for it. */
export default async function Page({ params }: Props) {
  const { id } = await params
  const { uploaded: copy, report } = await getCopy(themeImportContent)
  const context = await serverContext()
  // NOT_FOUND (no such theme) or a malformed id: the page says the theme is not there.
  const [needs, theme] = await Promise.all([
    call(appRouter.themes.checkNeeds, { id }, { context }).catch(orMissingOrFailed),
    call(appRouter.themes.get, { id }, { context }).catch(orMissingOrFailed),
  ])
  if (didFail(needs)) return <ServerLoadFailed failed={needs.failed} heading={copy.loadFailed} />
  if (didFail(theme)) return <ServerLoadFailed failed={theme.failed} heading={copy.loadFailed} />
  if (!needs || !theme) return <SectionEmpty {...themesContent.unavailable} icon={Palette} />
  return (
    <ThemeUploadedView
      copy={copy}
      reportCopy={report}
      theme={theme}
      needs={needs}
      origin={await storefrontOrigin()}
    />
  )
}
