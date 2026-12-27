import { storageQuery } from '@spa/lib/content-queries'
import FileStoragePage from '@spa/pages/content-area/file-storage-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/files/storage/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/content/files/storage/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(storageQuery())),
  head: () => ({ meta: [{ title: 'File storage' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: FileStoragePage,
})
