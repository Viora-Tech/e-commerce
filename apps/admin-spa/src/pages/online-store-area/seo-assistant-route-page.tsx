import { seoAssistantQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import SeoAssistantPage from '@/components/seo/seo-assistant-page'
import ServerLoadFailed from '@/components/states/server-load-failed'
import { seoAssistantContent } from '@/data/seo-assistant'
import { useCopy } from '@/hooks/use-copy'
import { didFail } from '@/lib/load-failure'

/** Search opportunities: the Next page's SeoAssistantPage, unchanged. */
export default function SeoAssistantRoutePage() {
  // Hooks
  const copy = useCopy(seoAssistantContent)
  const { data } = useSuspenseQuery(seoAssistantQuery())

  // Early returns
  if (didFail(data.view)) {
    return <ServerLoadFailed failed={data.view.failed} heading={copy.loadFailed} />
  }

  // Render logic
  return <SeoAssistantPage view={data.view} aiOn={data.aiOn} />
}
