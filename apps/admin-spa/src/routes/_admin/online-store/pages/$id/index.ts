import { pageFormQuery } from '@spa/lib/online-store-queries'
import PageDetailPage from '@spa/pages/online-store-area/page-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/online-store/pages/[id]/loading'

export const Route = createFileRoute('/_admin/online-store/pages/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(pageFormQuery(params.id))
      if (!data.page) throw notFound()
      return { title: data.page.title }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title || 'Page' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: PageDetailPage,
})
