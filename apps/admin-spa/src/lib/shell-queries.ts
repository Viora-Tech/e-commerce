/**
 * The shell's one query: session, stores and `store.shell` together, so the sidebar paints
 * with its counts on the first frame. React-free query options (a plain object): the router
 * loader and a SolidJS build use the same definition.
 */
import { queryKeys } from './query-keys'
import { fetchSession, fetchStores, type Session, type StoreOption } from './session'
import { activeStoreId, fetchShell, type Shell } from './shell'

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
      if (!session) throw new SignedOut('Not signed in')
      const [stores, { shell, storefrontUrl }] = await Promise.all([
        fetchStores(),
        fetchShell(activeStoreId(session)),
      ])
      return { session, stores, shell, storefrontUrl }
    },
    staleTime: 60_000,
  }
}
