import { appsOrNoStore } from '@spa/lib/apps-queries'
import AppSubPage from '@spa/pages/apps-area/app-sub-page'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/apps/[pluginId]/loading'
import Missing from '@/app/(admin)/not-found'
import { appPageTitle } from '@/apps/match-app-page'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/apps/$pluginId/$')({
  loader: async ({ params }) => {
    const apps = await appsOrNoStore()
    if (apps === undefined) throw redirect({ href: routes.selectStore() })
    const app = apps.find((a) => a.id === params.pluginId)
    if (!app) throw notFound()
    const path = params._splat ? params._splat.split('/').map(decodeURIComponent) : []
    return { title: appPageTitle(app, path) }
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? 'Apps' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: AppSubPage,
})
