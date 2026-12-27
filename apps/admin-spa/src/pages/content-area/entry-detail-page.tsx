import { entryDisplayName } from '@commerce/core/metaobjects'
import { entryQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import EntryForm from '@/components/metaobjects/entry-form'
import NotFoundPage from '../not-found-page'

/** One entry of a content type: the Next page's EntryForm, unchanged. */
export default function EntryDetailPage() {
  // Hooks
  const { type, id } = useParams({ from: '/_admin/content/metaobjects/$type/$id/' })
  const { data } = useSuspenseQuery(entryQuery(type, id))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  const { definition, entry } = data
  return (
    <EntryForm
      key={entry.id}
      definition={definition}
      entry={entry}
      title={entryDisplayName(definition.displayNameKey, entry.fields, entry.handle)}
    />
  )
}
