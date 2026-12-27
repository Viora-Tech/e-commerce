import { siteConfig } from '@commerce/config/site'
import { entriesQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import EntriesPage from '@/components/metaobjects/entries-page'
import NotFoundPage from '../not-found-page'

/** A content type's entries: the Next page's EntriesPage, unchanged. */
export default function EntriesListPage() {
  // Hooks
  const { type } = useParams({ from: '/_admin/content/metaobjects/$type/' })
  const { data } = useSuspenseQuery(entriesQuery(type))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  return (
    <EntriesPage
      definition={data.definition}
      initial={data.initial}
      initialPerPage={siteConfig.ui.rowsPerPage.default}
    />
  )
}
