import { Eye, Palette } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { Metadata } from 'next'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import SectionEmpty from '@/components/layout/section-empty'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ThemeNeedsCard from '@/components/themes/theme-needs-card'
import { previewUrl } from '@/components/themes/theme-types'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { didFail, loadFailure } from '@/lib/load-failure'
import { routes } from '@/lib/routes'
import { storefrontOrigin } from '@/lib/storefront-origin'

type Props = { params: Promise<{ id: string }> }

/** NOT_FOUND (no such theme) or a malformed id: the page says the theme is not there. */
function orMissingOrFailed(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'NOT_FOUND' || code === 'BAD_REQUEST') return null
  return loadFailure(error)
}

export const metadata: Metadata = { title: themeImportContent.uploaded.title }

/** Online Store › Themes › <theme> › Theme uploaded: what this store still lacks for it. */
export default async function Page({ params }: Props) {
  const { id } = await params
  const { uploaded: copy, report } = await getCopy(themeImportContent)
  const context = await serverContext()
  const [needs, theme] = await Promise.all([
    call(appRouter.themes.checkNeeds, { id }, { context }).catch(orMissingOrFailed),
    call(appRouter.themes.get, { id }, { context }).catch(orMissingOrFailed),
  ])
  if (didFail(needs)) return <ServerLoadFailed failed={needs.failed} heading={copy.loadFailed} />
  if (didFail(theme)) return <ServerLoadFailed failed={theme.failed} heading={copy.loadFailed} />
  if (!needs || !theme) return <SectionEmpty {...themesContent.unavailable} icon={Palette} />
  const origin = await storefrontOrigin()

  return (
    <PageBody>
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle(theme.name)}
        back={{ label: report.back, href: routes.onlineStore.themes() }}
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
              {report.preview}
            </Button>
            <Button
              nativeButton={false}
              render={<Link href={routes.onlineStore.themeEditor(theme.id)} />}
            >
              <Palette aria-hidden="true" />
              {report.customize}
            </Button>
          </>
        }
      />
      <ThemeNeedsCard copy={copy} needs={needs} />
    </PageBody>
  )
}
