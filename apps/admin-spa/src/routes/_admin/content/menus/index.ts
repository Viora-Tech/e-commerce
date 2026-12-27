import { menusQuery } from '@spa/lib/content-queries'
import MenusListPage from '@spa/pages/content-area/menus-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/menus/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/content/menus/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(menusQuery())),
  head: () => ({ meta: [{ title: 'Menus' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: MenusListPage,
})
