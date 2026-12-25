/**
 * `@/lib/auth` for the SPA: the signed-in member from Better Auth's own route. The server's
 * `auth()` object only answers the store list here; pages that need more of it stay in Next.
 */
import { fetchSession, fetchStores } from '@spa/lib/session'

export const getSession = () => fetchSession()

export function auth() {
  return {
    api: {
      listOrganizations: (_options?: { headers?: Headers }) => fetchStores(),
      getSession: (_options?: { headers?: Headers }) => fetchSession(),
    },
  }
}
