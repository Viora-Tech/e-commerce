import { productPageQuery } from '@spa/lib/products-queries'
import ProductFormPage from '@spa/pages/products-area/product-form-page'
import ProductNewSkeleton from '@spa/pages/products-area/product-new-skeleton'
import { createFileRoute } from '@tanstack/react-router'
import { productFormContent } from '@/data/product-form'

export const Route = createFileRoute('/_admin/products/new')({
  loader: ({ context }) => context.queryClient.ensureQueryData(productPageQuery(null)),
  head: () => ({ meta: [{ title: productFormContent.newTitle }] }),
  pendingComponent: ProductNewSkeleton,
  component: ProductFormPage,
})
