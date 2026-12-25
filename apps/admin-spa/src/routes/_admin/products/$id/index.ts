import { isRecordId, productPageQuery } from '@spa/lib/products-queries'
import ProductFormPage from '@spa/pages/products-area/product-form-page'
import { createFileRoute } from '@tanstack/react-router'
import ProductPageSkeleton from '@/components/products/product-page-skeleton'

export const Route = createFileRoute('/_admin/products/$id/')({
  // Other words here (gift-cards, preorders, bulk-write) are pages not moved yet: no read.
  loader: ({ context, params }) =>
    isRecordId(params.id) ? context.queryClient.ensureQueryData(productPageQuery(params.id)) : null,
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.page?.product?.title || 'Product' }],
  }),
  pendingComponent: ProductPageSkeleton,
  component: ProductFormPage,
})
