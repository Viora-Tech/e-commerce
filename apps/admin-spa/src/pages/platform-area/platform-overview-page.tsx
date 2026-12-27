import { platformOverviewQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PlatformOverviewView from '@/components/platform/platform-overview-view'
import { platformContent } from '@/data/platform'
import { useCopy } from '@/hooks/use-copy'

/** Platform console → Overview: the Next page's view, unchanged. */
export default function PlatformOverviewPage() {
  // Hooks
  const copy = useCopy(platformContent)
  const { data } = useSuspenseQuery(platformOverviewQuery())

  // Render logic
  return <PlatformOverviewView overview={data} copy={copy} />
}
