import { fileFilter, fileQuery } from '@spa/lib/content-queries'
import FileDetailPage from '@spa/pages/content-area/file-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/files/[id]/loading'
import Missing from '@/app/(admin)/content/files/[id]/not-found'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/content/files/$id/')({
  // The library's filter decides the previous / next file, so a new filter reads again.
  loaderDeps: ({ search }) => fileFilter(search as SearchParams),
  loader: ({ context, params, deps }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(fileQuery(params.id, deps))
      if (!data) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'File' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: FileDetailPage,
})
