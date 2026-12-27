import { platformUsersQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLoaderDeps } from '@tanstack/react-router'
import PlatformUsersView from '@/components/platform/platform-users-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'

/** Platform console → Users: the Next page's view, unchanged, for the address's search. */
export default function PlatformUsersPage() {
  // Hooks
  const copy = useCopy(platformContent)
  const filters = useLoaderDeps({ from: '/platform/users/' })
  const { data } = useSuspenseQuery(platformUsersQuery(filters))

  // Render logic
  return <PlatformUsersView list={data} copy={copy} q={filters.q} />
}
