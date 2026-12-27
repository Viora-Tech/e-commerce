import { themesLibraryQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ServerLoadFailed from '@/components/states/server-load-failed'
import ThemesLibrary from '@/components/themes/themes-library'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { didFail } from '@/lib/load-failure'

/** Themes: the Next page's ThemesLibrary, unchanged ("Could not load themes" when the list fails). */
export default function ThemesLibraryPage() {
  // Hooks
  const copy = useCopy(themesContent.library)
  const { data } = useSuspenseQuery(themesLibraryQuery())

  // Early returns
  if (didFail(data.themes)) {
    return <ServerLoadFailed failed={data.themes.failed} heading={copy.loadFailed} />
  }

  // Render logic
  return (
    <ThemesLibrary
      initial={data.themes}
      origin={data.origin}
      canPublish={data.canPublish}
      canManagePacks={data.canManagePacks}
      holds={data.holds}
      passwordOn={data.passwordOn}
      performance={data.performance}
    />
  )
}
