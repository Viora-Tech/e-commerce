import { definitionsQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import DefinitionsPage from '@/components/metaobjects/definitions-page'

/** Content types: the Next page's DefinitionsPage, unchanged. */
export default function DefinitionsListPage() {
  // Hooks
  const { data } = useSuspenseQuery(definitionsQuery())

  // Render logic
  return <DefinitionsPage definitions={data} />
}
