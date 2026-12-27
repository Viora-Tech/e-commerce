import { Palette } from '@commerce/ui/icons'
import { themeUploadedQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import SectionEmpty from '@/components/layout/section-empty'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ThemeUploadedView from '@/components/themes/theme-uploaded-view'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { didFail } from '@/lib/load-failure'

/** Theme uploaded: the Next page's ThemeUploadedView, unchanged. */
export default function ThemeUploadedPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/online-store/themes/$id/uploaded/' })
  const { uploaded: copy, report } = useCopy(themeImportContent)
  const { data } = useSuspenseQuery(themeUploadedQuery(id))

  // Early returns
  const { needs, theme } = data
  if (didFail(needs)) return <ServerLoadFailed failed={needs.failed} heading={copy.loadFailed} />
  if (didFail(theme)) return <ServerLoadFailed failed={theme.failed} heading={copy.loadFailed} />
  if (!needs || !theme) return <SectionEmpty {...themesContent.unavailable} icon={Palette} />

  // Render logic
  return (
    <ThemeUploadedView
      copy={copy}
      reportCopy={report}
      theme={theme}
      needs={needs}
      origin={data.origin}
    />
  )
}
