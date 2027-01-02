/**
 * Before the router starts: put a shell into the query cache so the `_admin` route's
 * `ensureQueryData(shellQuery())` answers at once and the grey skeleton never shows.
 *
 * 1. The page carries the shell (scripts/serve.ts read it with the member's cookie): used as
 *    fresh data, and kept for the next visit.
 * 2. Else the shell kept from the last visit (shell-cache.ts): drawn at once, read again now.
 * 3. Else nothing to draw yet: the read starts now rather than when the router gets to it.
 */
import type { QueryClient } from '@tanstack/react-query'
import { authClient } from '@/lib/auth-client'
import { queryKeys } from './query-keys'
import { browserStorage, clearShellCache, readShellCache, saveShellCache } from './shell-cache'
import { isShellPath, readInlineShell } from './shell-inline'
import { SignedOut, shellQuery } from './shell-queries'

export type Seeded = 'inline' | 'cache' | null

/** Seeds the shell query from the page or the kept copy; says which one it used. */
export function seedShell(
  queryClient: QueryClient,
  doc: Pick<Document, 'getElementById'>,
  storage = browserStorage(),
  now = Date.now(),
): Seeded {
  const inline = readInlineShell(doc)
  if (inline) {
    queryClient.setQueryData(queryKeys.shell, inline, { updatedAt: now })
    saveShellCache(inline, storage, now)
    return 'inline'
  }
  const kept = readShellCache(storage, now)
  if (kept) {
    // Marked old (updatedAt 0) so every reader sees it as stale and the fresh copy replaces it.
    queryClient.setQueryData(queryKeys.shell, kept.data, { updatedAt: 0 })
    return 'cache'
  }
  return null
}

/**
 * Seeds the shell and starts its read. `onSignedOut` runs when a kept shell turns out to belong
 * to nobody (the read says signed out): the caller sends the member to the sign-in page.
 */
export function bootShell(queryClient: QueryClient, onSignedOut: () => void): Seeded {
  if (typeof window === 'undefined' || !isShellPath(window.location.pathname)) return null
  const seeded = seedShell(queryClient, document)
  // Sign-out, sign-in (another member) and store switches: the kept shell is someone else's now.
  authClient.$store.listen('$sessionSignal', () => clearShellCache())
  if (seeded !== 'inline') {
    queryClient.fetchQuery({ ...shellQuery(), staleTime: 0 }).catch((err: unknown) => {
      // With nothing seeded the route's own ensureQueryData gets the same answer and redirects.
      if (seeded === 'cache' && err instanceof SignedOut) {
        queryClient.removeQueries({ queryKey: queryKeys.shell })
        onSignedOut()
      }
    })
  }
  return seeded
}
