import { collectionDetailQuery } from '@spa/lib/products-queries'
import CollectionFormPage from '@spa/pages/products-area/collection-form-page'
import { createFileRoute } from '@tanstack/react-router'
import { collectionFormContent } from '@/data/collections'

export const Route = createFileRoute('/_admin/products/collections/$id')({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(collectionDetailQuery(params.id)),
  // The collection's name in the tab ("Mice").
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.collection?.title || collectionFormContent.editTitle }],
  }),
  component: CollectionFormPage,
})
