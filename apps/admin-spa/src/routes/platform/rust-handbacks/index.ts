import {
  handbacksFilters,
  platformCheckoutShadowQuery,
  platformHandbacksQuery,
} from '@spa/lib/platform-queries'
import PlatformHandbacksPage from '@spa/pages/platform-area/platform-handbacks-page'
import { createFileRoute } from '@tanstack/react-router'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/platform/rust-handbacks/')({
  // The period and server live in the address (tab links), so each change reads again.
  loaderDeps: ({ search }) => handbacksFilters(search as SearchParams),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.ensureQueryData(platformHandbacksQuery(deps)),
      context.queryClient.ensureQueryData(platformCheckoutShadowQuery()),
    ]),
  component: PlatformHandbacksPage,
})
