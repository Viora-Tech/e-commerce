import type { ThemeNeeds } from '@commerce/core/theme-file'
import { Eye, Palette } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import ThemeNeedsCard from '@/components/themes/theme-needs-card'
import { previewUrl } from '@/components/themes/theme-types'
import type { themeImportContent } from '@/data/theme-import'
import { routes } from '@/lib/routes'

type ThemeUploadedViewProps = {
  copy: (typeof themeImportContent)['uploaded']
  /** The import report's copy: back, preview and customize. */
  reportCopy: (typeof themeImportContent)['report']
  theme: { id: string; name: string; previewToken: string }
  needs: ThemeNeeds
  /** The store's public origin, for the preview link. */
  origin: string
}

/**
 * Online Store › Themes › <theme> › Theme uploaded: what this store still lacks for it. Shared
 * by the Next page and the SPA route.
 */
export default function ThemeUploadedView({
  copy,
  reportCopy,
  theme,
  needs,
  origin,
}: ThemeUploadedViewProps) {
  // Render logic
  return (
    <PageBody>
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle(theme.name)}
        back={{ label: reportCopy.back, href: routes.onlineStore.themes() }}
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
              {reportCopy.preview}
            </Button>
            <Button
              nativeButton={false}
              render={<Link href={routes.onlineStore.themeEditor(theme.id)} />}
            >
              <Palette aria-hidden="true" />
              {reportCopy.customize}
            </Button>
          </>
        }
      />
      <ThemeNeedsCard copy={copy} needs={needs} />
    </PageBody>
  )
}
