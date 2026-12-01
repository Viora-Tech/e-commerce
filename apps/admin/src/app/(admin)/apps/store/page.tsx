import { catalogueApps } from '@commerce/core/app-catalogue'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import AppStore from '@/components/apps/store/app-store'
import { storeApps } from '@/lib/app-store'
import { routes } from '@/lib/routes'
import { listApps } from '@/lib/shell-data'
import { orNoStore } from '@/lib/store-guard'

export const metadata: Metadata = { title: 'App Store' }

type Props = { searchParams: Promise<{ category?: string | string[] }> }

/**
 * `/apps/store`: browsing apps to add inside the admin, as Shopify's App Store home (owner,
 * 1 Dec 2026; it redirected to the App Store website since 23 Oct, which stays for visitors and
 * is linked at the bottom). Lists only the apps this deployment ships, priced for this store.
 */
export default async function Page({ searchParams }: Props) {
  const { category } = await searchParams
  const apps = await listApps().catch(orNoStore(undefined))
  if (apps === undefined) redirect(routes.selectStore())
  return (
    <AppStore
      apps={storeApps(apps, catalogueApps())}
      initialCategory={(Array.isArray(category) ? category[0] : category) ?? null}
    />
  )
}
