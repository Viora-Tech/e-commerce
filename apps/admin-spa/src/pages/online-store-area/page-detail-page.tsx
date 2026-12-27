import { pageFormQuery } from '@spa/lib/online-store-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import PageForm from '@/components/online-store/page-form'
import NotFoundPage from '../not-found-page'

/** One page: the Next page's PageForm, unchanged; `?from=seo` returns to SEO. */
export default function PageDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/online-store/pages/$id/' })
  const { from } = useOpenedSearch()
  const { data } = useSuspenseQuery(pageFormQuery(id))

  // Early returns
  if (!data.page) return <NotFoundPage />

  // Render logic
  return (
    <PageForm
      page={data.page}
      suffixes={data.suffixes}
      contentHref={data.contentHref}
      storefrontOrigin={data.origin}
      storeName={data.storeName}
      neighbours={data.neighbours}
      fromSeo={from === 'seo'}
    />
  )
}
