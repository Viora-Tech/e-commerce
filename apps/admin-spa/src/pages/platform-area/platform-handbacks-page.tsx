import { platformHandbacksQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLoaderDeps } from '@tanstack/react-router'
import PlatformHandbacksView from '@/components/platform/platform-handbacks-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'

/** Platform console → Rust hand-backs: the Next page's view, unchanged, for the address's filters. */
export default function PlatformHandbacksPage() {
  // Hooks
  const copy = useCopy(platformContent)
  const f = useLoaderDeps({ from: '/platform/rust-handbacks/' })
  const { data } = useSuspenseQuery(platformHandbacksQuery(f))

  // Render logic
  return <PlatformHandbacksView list={data} copy={copy} period={f.period} service={f.service} />
}
