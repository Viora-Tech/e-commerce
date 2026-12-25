import { variantProductQuery } from '@spa/lib/products-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import VariantPage from '@/components/products/variant-page/variant-page'
import NotFoundPage from '../not-found-page'

/** A variant's own page: the Next page's VariantPage, unchanged. */
export default function VariantRoutePage() {
  // Hooks
  const { id, variantId } = useParams({ from: '/_admin/products/$id/variants/$variantId' })
  const { data: product } = useSuspenseQuery(variantProductQuery(id))

  // Early returns
  if (!product?.variants.some((v) => v.id === variantId)) return <NotFoundPage />

  // Render logic
  // Keyed by the variant: switching to another one starts from its own saved values.
  return <VariantPage key={variantId} product={product} variantId={variantId} />
}
