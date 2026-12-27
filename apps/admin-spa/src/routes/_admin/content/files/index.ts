import { filesQuery } from '@spa/lib/content-queries'
import FilesListPage from '@spa/pages/content-area/files-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/files/loading'
import Missing from '@/app/(admin)/not-found'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/content/files/')({
  // The first page is read once, for the address the library opened on; the library fetches
  // its own rows as folders and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(filesQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Files' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: FilesListPage,
})
