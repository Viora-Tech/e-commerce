import { platformStoresQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLoaderDeps } from '@tanstack/react-router'
import PlatformStoresView from '@/components/platform/platform-stores-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'

/** Platform console → Stores: the Next page's view, unchanged, for the address's filters. */
export default function PlatformStoresPage() {
  // Hooks
  const copy = useCopy(platformContent)
  const filters = useLoaderDeps({ from: '/platform/stores/' })
  const { data } = useSuspenseQuery(platformStoresQuery(filters))

  // Render logic
  return <PlatformStoresView list={data} copy={copy} q={filters.q} state={filters.state} />
}
