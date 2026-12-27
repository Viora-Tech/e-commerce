import { appInstallQuery } from '@spa/lib/apps-queries'
import AppInstallRoutePage from '@spa/pages/apps-area/app-install-page'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/apps/loading'
import { routes } from '@/lib/routes'

const first = (value: unknown) =>
  typeof value === 'string' ? value : Array.isArray(value) ? (value[0] as string) : undefined

/**
 * `/apps/install?app=<pluginId>`: Shopify's install page for one app. A member of several
 * stores picks one first (`&store=<id>` once picked); an app already installed opens instead.
 */
export const Route = createFileRoute('/_admin/apps/install/')({
  validateSearch: (s: Record<string, unknown>) => ({ app: first(s.app), store: first(s.store) }),
  loaderDeps: ({ search }) => ({ app: search.app, store: search.store }),
  loader: async ({ context, deps }) => {
    if (!deps.app) throw redirect({ href: routes.apps.store() })
    const data = await context.queryClient.fetchQuery(
      appInstallQuery({ app: deps.app, store: deps.store }),
    )
    if (data.kind === 'open') throw redirect({ href: data.href })
    return null
  },
  head: () => ({ meta: [{ title: 'Install app' }] }),
  pendingComponent: Pending,
  component: AppInstallRoutePage,
})
