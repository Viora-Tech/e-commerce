import { productPageQuery } from '@spa/lib/products-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ProductForm from '@/components/products/product-form'
import NotFoundPage from '../not-found-page'

type ProductFormLoadedProps = {
  /** The product, or null for "Add product". */
  id: string | null
}

/** The Next page's ProductForm, unchanged, fed by the route loader's `products.getPage` read. */
export default function ProductFormLoaded({ id }: ProductFormLoadedProps) {
  // Hooks
  const { data } = useSuspenseQuery(productPageQuery(id))

  // Early returns
  if (!data.page || (id && !data.page.product)) return <NotFoundPage />

  // Render logic
  const { page } = data
  return (
    <ProductForm
      key={id ?? 'new'}
      product={page.product ?? null}
      facets={page.facets}
      boxPresets={page.boxPresets}
      storefrontOrigin={data.storefrontOrigin}
      aiWriter={page.aiWriter}
      layout={data.layout}
      apps={data.apps}
    />
  )
}
