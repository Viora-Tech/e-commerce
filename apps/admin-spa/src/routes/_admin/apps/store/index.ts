import { appsOrNoStore } from '@spa/lib/apps-queries'
import AppStorePage from '@spa/pages/apps-area/app-store-page'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/apps/loading'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/apps/store/')({
  loader: async () => {
    if ((await appsOrNoStore()) === undefined) throw redirect({ href: routes.selectStore() })
  },
  head: () => ({ meta: [{ title: 'App Store' }] }),
  pendingComponent: Pending,
  component: AppStorePage,
})
