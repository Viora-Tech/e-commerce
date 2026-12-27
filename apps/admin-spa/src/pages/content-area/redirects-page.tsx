import { redirectsQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import RedirectsList from '@/components/redirects/redirects-list'

/** URL redirects: the Next page's RedirectsList, unchanged. */
export default function RedirectsPage() {
  // Hooks
  const { data } = useSuspenseQuery(redirectsQuery())

  // Render logic
  return <RedirectsList initial={data} />
}
