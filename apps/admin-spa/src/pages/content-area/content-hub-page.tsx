import { contentHubQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ContentHub from '@/components/content/content-hub'

/** Content: the Next page's ContentHub, unchanged. */
export default function ContentHubPage() {
  // Hooks
  const { data } = useSuspenseQuery(contentHubQuery())

  // Render logic
  return <ContentHub facts={data} />
}
