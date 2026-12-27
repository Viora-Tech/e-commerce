/**
 * What the Apps pages read before they render: the same reads the Next server pages make
 * (apps/admin/src/app/(admin)/apps/**), as React-free query options. The store's apps come
 * from the shell query (the Next pages' `listApps()` reads the layout's `store.shell` too).
 */

import { api } from '@/lib/api-client'
import { openHref } from '@/lib/app-access'
import { routes } from '@/lib/routes'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { fetchSession, fetchStores } from './session'
import { shellApps, shellQuery } from './shell-queries'

/**
 * The store's apps, as `listApps().catch(orNoStore(undefined))`: undefined without a store
 * (the route sends the member to the store picker); throws when the role cannot read apps.
 */
export async function appsOrNoStore() {
  const data = await queryClient.ensureQueryData(shellQuery())
  if (!data.shell) return undefined
  if (!data.shell.apps) throw new Error('Your role cannot read apps')
  return data.shell.apps
}

/**
 * `/apps/install?app=<id>`: which screen the install page shows. A member of several stores
 * picks one first (`&store=<id>`); an app already installed opens instead.
 */
export function appInstallQuery(input: { app: string; store: string | undefined }) {
  return {
    queryKey: queryKeys.apps.install(input),
    queryFn: async () => {
      const [session, stores] = await Promise.all([fetchSession(), fetchStores()])
      const activeId = session?.session.activeOrganizationId ?? null
      const apps = await shellApps().catch(() => [])
      if (stores.length > 1 && input.store !== activeId) {
        const installedIn = await api.account
          .storesWithApp({ appId: input.app })
          .catch((): string[] => [])
        return {
          kind: 'pick' as const,
          appName: apps.find((a) => a.id === input.app)?.name ?? input.app,
          stores: stores.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
          activeId,
          installedIn,
        }
      }
      const app = apps.find((a) => a.id === input.app && !a.builtIn)
      if (!app) return { kind: 'unknown' as const }
      if (app.installed) return { kind: 'open' as const, href: openHref(app) ?? routes.apps.list() }
      return { kind: 'install' as const, app }
    },
    staleTime: 0,
  }
}
