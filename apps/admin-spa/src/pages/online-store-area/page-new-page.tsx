import { pageFormQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PageForm from '@/components/online-store/page-form'

/** Shopify's Add page: the Next page's PageForm with nothing in it; Save creates the page. */
export default function PageNewPage() {
  // Hooks
  const { data } = useSuspenseQuery(pageFormQuery(null))

  // Render logic
  return (
    <PageForm
      page={null}
      suffixes={data.suffixes}
      storefrontOrigin={data.origin}
      storeName={data.storeName}
    />
  )
}
