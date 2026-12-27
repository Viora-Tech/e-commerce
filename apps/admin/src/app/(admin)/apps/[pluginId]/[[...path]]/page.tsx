import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { appPageTitle } from '@/apps/match-app-page'
import { resolveAppPage } from '@/apps/resolve-app-page'
import AppPageView from '@/components/apps/app-page-view'
import { routes } from '@/lib/routes'
import { listAppBars, listApps } from '@/lib/shell-data'
import { orNoStore } from '@/lib/store-guard'

type Params = { params: Promise<{ pluginId: string; path?: string[] }> }

/** The tab reads the app's name, with the page's tab label after the first page. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { pluginId, path = [] } = await params
  // The layout's `store.shell` read (one call per request, shared with the layout and the page).
  const apps = await listApps().catch(() => [])
  return {
    title: appPageTitle(
      apps.find((a) => a.id === pluginId),
      path,
    ),
  }
}

/**
 * An installed app's pages, Shopify style: `/apps/<pluginId>/<path>` inside the
 * normal admin shell (components/apps/app-page-view, shared with the SPA).
 */
export default async function AppPage({ params }: Params) {
  const { pluginId, path = [] } = await params
  const [apps, bars] = await Promise.all([listApps().catch(orNoStore(undefined)), listAppBars()])
  if (apps === undefined) redirect(routes.selectStore())
  const app = apps.find((a) => a.id === pluginId)
  if (!app) notFound()
  const resolved = resolveAppPage(app, path)
  if (!resolved) notFound()
  return <AppPageView app={app} resolved={resolved} statusPill={bars[app.id]?.statusPill ?? null} />
}
