import { definitionQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import EntryForm from '@/components/metaobjects/entry-form'
import NotFoundPage from '../not-found-page'

/** New entry of a content type: the Next page's EntryForm, unchanged. */
export default function EntryNewPage() {
  // Hooks
  const { type } = useParams({ from: '/_admin/content/metaobjects/$type/new/' })
  const { data: definition } = useSuspenseQuery(definitionQuery(type))

  // Early returns
  if (!definition) return <NotFoundPage />

  // Render logic
  return <EntryForm definition={definition} entry={null} title={null} />
}
