import { menuQuery } from '@spa/lib/content-queries'
import MenuDetailPage from '@spa/pages/content-area/menu-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/menus/[id]/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/content/menus/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(menuQuery(params.id))
      if (!data) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'Menus' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: MenuDetailPage,
})
