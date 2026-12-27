import { platformStoreQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import PlatformStoreView from '@/components/platform/platform-store-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'
import NotFoundPage from '../not-found-page'

/** Platform console → one store: the Next page's view, unchanged. */
export default function PlatformStorePage() {
  // Hooks
  const { id } = useParams({ from: '/platform/stores/$id/' })
  const copy = useCopy(platformContent)
  const { data } = useSuspenseQuery(platformStoreQuery(id))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  return <PlatformStoreView detail={data} copy={copy} />
}
