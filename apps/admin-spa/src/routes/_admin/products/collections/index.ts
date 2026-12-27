import { collectionsListQuery } from '@spa/lib/products-queries'
import CollectionsListPage from '@spa/pages/products-area/collections-list-page'
import CollectionsListSkeleton from '@spa/pages/products-area/collections-list-skeleton'
import { createFileRoute } from '@tanstack/react-router'
import { collectionsListContent } from '@/data/collections'

export const Route = createFileRoute('/_admin/products/collections/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(collectionsListQuery()),
  head: () => ({ meta: [{ title: collectionsListContent.title }] }),
  pendingComponent: CollectionsListSkeleton,
  component: CollectionsListPage,
})
