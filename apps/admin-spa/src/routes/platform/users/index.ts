import { platformUsersQuery, usersFilters } from '@spa/lib/platform-queries'
import PlatformUsersPage from '@spa/pages/platform-area/platform-users-page'
import { createFileRoute } from '@tanstack/react-router'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/platform/users/')({
  // The filters and page live in the address (links and a plain GET form), so each change reads again.
  loaderDeps: ({ search }) => usersFilters(search as SearchParams),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(platformUsersQuery(deps)),
  component: PlatformUsersPage,
})
