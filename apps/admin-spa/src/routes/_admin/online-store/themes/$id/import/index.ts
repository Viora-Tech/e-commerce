import { themeImportQuery } from '@spa/lib/online-store-queries'
import ThemeImportReportPage from '@spa/pages/online-store-area/theme-import-report-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/themes/[id]/import/loading'

export const Route = createFileRoute('/_admin/online-store/themes/$id/import/')({
  loader: ({ context, params }) =>
    storeGuard(() => context.queryClient.ensureQueryData(themeImportQuery(params.id))),
  head: () => ({ meta: [{ title: 'Import report' }] }),
  pendingComponent: Pending,
  component: ThemeImportReportPage,
})
