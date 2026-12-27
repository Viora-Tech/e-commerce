import { platformStoresQuery, storesFilters } from '@spa/lib/platform-queries'
import PlatformStoresPage from '@spa/pages/platform-area/platform-stores-page'
import { createFileRoute } from '@tanstack/react-router'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/platform/stores/')({
  // The filters and page live in the address (links and a plain GET form), so each change reads again.
  loaderDeps: ({ search }) => storesFilters(search as SearchParams),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(platformStoresQuery(deps)),
  component: PlatformStoresPage,
})
