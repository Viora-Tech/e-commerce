import { themeUploadedQuery } from '@spa/lib/online-store-queries'
import ThemeUploadedPage from '@spa/pages/online-store-area/theme-uploaded-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/themes/[id]/uploaded/loading'
import { themeImportContent } from '@/data/theme-import'

export const Route = createFileRoute('/_admin/online-store/themes/$id/uploaded/')({
  loader: ({ context, params }) =>
    storeGuard(() => context.queryClient.ensureQueryData(themeUploadedQuery(params.id))),
  head: () => ({ meta: [{ title: themeImportContent.uploaded.title }] }),
  pendingComponent: Pending,
  component: ThemeUploadedPage,
})
