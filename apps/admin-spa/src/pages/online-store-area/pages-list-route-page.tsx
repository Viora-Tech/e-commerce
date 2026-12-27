import { pagesListQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PagesList from '@/components/online-store/pages-list'

/** Pages: the Next page's PagesList, unchanged. */
export default function PagesListRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(pagesListQuery())

  // Render logic
  return <PagesList storefrontOrigin={data.origin} passwordOn={data.passwordOn} />
}
