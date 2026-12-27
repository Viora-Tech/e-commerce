import { seoReportQuery } from '@spa/lib/online-store-queries'
import SeoReportRoutePage from '@spa/pages/online-store-area/seo-report-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/seo/loading'

export const Route = createFileRoute('/_admin/online-store/seo/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(seoReportQuery())),
  head: () => ({ meta: [{ title: 'SEO' }] }),
  pendingComponent: Pending,
  component: SeoReportRoutePage,
})
