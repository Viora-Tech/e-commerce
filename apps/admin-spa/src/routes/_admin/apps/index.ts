import AppsListPage from '@spa/pages/apps-area/apps-list-page'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/apps/loading'

export const Route = createFileRoute('/_admin/apps/')({
  head: () => ({ meta: [{ title: 'Apps' }] }),
  pendingComponent: Pending,
  component: AppsListPage,
})
