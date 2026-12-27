import { appsOrNoStore } from '@spa/lib/apps-queries'
import AppRootPage from '@spa/pages/apps-area/app-root-page'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/apps/[pluginId]/loading'
import Missing from '@/app/(admin)/not-found'
import { appPageTitle } from '@/apps/match-app-page'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/apps/$pluginId/')({
  loader: async ({ params }) => {
    const apps = await appsOrNoStore()
    if (apps === undefined) throw redirect({ href: routes.selectStore() })
    const app = apps.find((a) => a.id === params.pluginId)
    if (!app) throw notFound()
    return { title: appPageTitle(app, []) }
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? 'Apps' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: AppRootPage,
})
