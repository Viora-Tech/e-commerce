import { productsListQuery } from '@spa/lib/products-queries'
import ProductsListPage from '@spa/pages/products-area/products-list-page'
import { createFileRoute } from '@tanstack/react-router'
import ProductsListSkeleton from '@/components/products/products-list-skeleton'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/products/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(productsListQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Products' }] }),
  pendingComponent: ProductsListSkeleton,
  component: ProductsListPage,
})
