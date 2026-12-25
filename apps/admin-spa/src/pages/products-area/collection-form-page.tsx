import { collectionDetailQuery } from '@spa/lib/products-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CollectionForm from '@/components/collections/collection-form'
import type { LoadedCollection } from '@/components/collections/form-state'
import NotFoundPage from '../not-found-page'

/** Create collection (no id) or one collection: the Next page's CollectionForm, unchanged. */
export default function CollectionFormPage() {
  // Hooks
  const { id }: { id?: string } = useParams({ strict: false })
  const { data } = useSuspenseQuery(collectionDetailQuery(id ?? null))

  // Early returns
  if (id && !data.collection) return <NotFoundPage />

  // Render logic
  return (
    <CollectionForm
      key={id ?? 'new'}
      collection={data.collection as unknown as LoadedCollection | null}
      storefrontOrigin={data.storefrontOrigin}
    />
  )
}
