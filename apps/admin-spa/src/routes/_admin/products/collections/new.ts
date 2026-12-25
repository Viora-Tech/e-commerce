import { collectionDetailQuery } from '@spa/lib/products-queries'
import CollectionFormPage from '@spa/pages/products-area/collection-form-page'
import { createFileRoute } from '@tanstack/react-router'
import { collectionFormContent } from '@/data/collections'

export const Route = createFileRoute('/_admin/products/collections/new')({
  loader: ({ context }) => context.queryClient.ensureQueryData(collectionDetailQuery(null)),
  head: () => ({ meta: [{ title: collectionFormContent.newTitle }] }),
  component: CollectionFormPage,
})
