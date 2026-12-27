import { seoAssistantQuery } from '@spa/lib/online-store-queries'
import SeoAssistantRoutePage from '@spa/pages/online-store-area/seo-assistant-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/seo/loading'

export const Route = createFileRoute('/_admin/online-store/seo/assistant/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(seoAssistantQuery())),
  head: () => ({ meta: [{ title: 'Search opportunities' }] }),
  pendingComponent: Pending,
  component: SeoAssistantRoutePage,
})
