import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import AppInstallPage from '@/components/apps/install/app-install-page'
import InstallStorePicker from '@/components/apps/install/install-store-picker'
import UnknownApp from '@/components/apps/install/unknown-app'
import { getSession } from '@/lib/auth'
import { openHref } from '@/lib/app-access'
import { routes } from '@/lib/routes'
import { listApps, listStores, storesWithApp } from '@/lib/shell-data'

export const metadata: Metadata = { title: 'Install app' }

type Props = { searchParams: Promise<{ app?: string | string[]; store?: string | string[] }> }

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/**
 * `/apps/install?app=<pluginId>`: Shopify's install page for one app. The entry point for the
 * App Store (in the admin and on the website): sign-in comes first like any admin page (the
 * layout returns here after it), then a member of several stores picks one (`&store=<id>` once
 * picked), then the install page. An app already installed opens instead.
 */
export default async function Page({ searchParams }: Props) {
  const params = await searchParams
  const id = first(params.app)
  if (!id) redirect(routes.apps.store())

  const [session, stores] = await Promise.all([getSession(), listStores()])
  const activeId =
    (session?.session as { activeOrganizationId?: string | null } | undefined)
      ?.activeOrganizationId ?? null
  const chosen = first(params.store)
  const apps = await listApps().catch(() => [])
  if (stores.length > 1 && chosen !== activeId) {
    const installedIn = await storesWithApp(id)
    return (
      <InstallStorePicker
        appId={id}
        appName={apps.find((a) => a.id === id)?.name ?? id}
        stores={stores.map((s) => ({ id: s.id, name: s.name, slug: s.slug }))}
        activeStoreId={activeId}
        installedStoreIds={installedIn}
      />
    )
  }
  const app = apps.find((a) => a.id === id && !a.builtIn)
  if (!app) return <UnknownApp />
  if (app.installed) redirect(openHref(app) ?? routes.apps.list())
  return <AppInstallPage app={app} />
}
