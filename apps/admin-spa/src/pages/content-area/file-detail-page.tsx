import { fileQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLoaderDeps, useParams } from '@tanstack/react-router'
import MediaFilePage from '@/components/media/media-file-page'
import NotFoundPage from '../not-found-page'

/** One file: the Next page's MediaFilePage, unchanged. */
export default function FileDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/content/files/$id/' })
  const filter = useLoaderDeps({ from: '/_admin/content/files/$id/' })
  const { data } = useSuspenseQuery(fileQuery(id, filter))

  // Early returns
  if (!data) return <NotFoundPage />

  // Render logic
  return (
    <MediaFilePage
      key={id}
      file={data.file}
      usedIn={data.usedIn}
      neighbours={data.neighbours}
      filter={filter}
    />
  )
}
