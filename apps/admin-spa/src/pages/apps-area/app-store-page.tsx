import { catalogueApps } from '@commerce/core/app-catalogue'
import { shellQuery } from '@spa/lib/shell-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import AppStore from '@/components/apps/store/app-store'
import { storeApps } from '@/lib/app-store'

/** `/apps/store`: the Next page's AppStore, unchanged. */
export default function AppStorePage() {
  // Hooks
  const { category } = useOpenedSearch()
  const { data } = useSuspenseQuery(shellQuery())

  // Render logic
  return (
    <AppStore
      apps={storeApps(data.shell?.apps ?? [], catalogueApps())}
      initialCategory={(Array.isArray(category) ? category[0] : category) ?? null}
    />
  )
}
