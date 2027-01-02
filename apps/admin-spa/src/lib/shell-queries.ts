/**
 * The shell's one query: session, stores and `store.shell` together, so the sidebar paints
 * with its counts on the first frame. React-free query options (a plain object): the router
 * loader and a SolidJS build use the same definition. Each fresh answer is kept for the next
 * visit (shell-cache.ts); the page may already carry one (shell-boot.ts).
 */
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { fetchSession, fetchStores, type Session, type StoreOption } from './session'
import { activeStoreId, fetchShell, type Shell } from './shell'
import { clearShellCache, saveShellCache } from './shell-cache'

export type ShellData = {
  session: Session
  stores: StoreOption[]
  shell: Shell | null
  storefrontUrl: string
}

/** Thrown when nobody is signed in: the admin route sends the member to /login. */
export class SignedOut extends Error {}

export function shellQuery() {
  return {
    queryKey: queryKeys.shell,
    queryFn: async (): Promise<ShellData> => {
      const session = await fetchSession()
      if (!session) {
        clearShellCache()
        throw new SignedOut('Not signed in')
      }
      const [stores, { shell, storefrontUrl }] = await Promise.all([
        fetchStores(),
        fetchShell(activeStoreId(session)),
      ])
      const data = { session, stores, shell, storefrontUrl }
      saveShellCache(data)
      return data
    },
    staleTime: 60_000,
  }
}

/** The store's apps from the shell (`listApps()` in the Next pages); [] when unreadable. */
export async function shellApps() {
  const data = await queryClient.ensureQueryData(shellQuery())
  return data.shell?.apps ?? []
}
