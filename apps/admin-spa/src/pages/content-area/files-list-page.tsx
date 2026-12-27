import { filesQuery } from '@spa/lib/content-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import MediaLibrary from '@/components/media/media-library'

/** Files: the Next page's MediaLibrary, unchanged, fed by the loader's first read. */
export default function FilesListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(filesQuery(search))

  // Render logic
  return <MediaLibrary initial={data} />
}
