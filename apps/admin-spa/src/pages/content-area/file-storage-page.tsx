import { storageQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import FileStorageView from '@/components/media/file-storage-view'

/** File storage: the Next page's FileStorageView, unchanged. */
export default function FileStoragePage() {
  // Hooks
  const { data } = useSuspenseQuery(storageQuery())

  // Render logic
  return <FileStorageView usage={data} />
}
