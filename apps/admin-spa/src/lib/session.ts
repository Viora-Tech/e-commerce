/**
 * The member's session and stores, read from Better Auth's own routes (the same cookie the Next
 * admin uses). Plain fetch, no React: the router's beforeLoad and a SolidJS build can call it.
 */
export type SessionUser = { id: string; name: string; email: string; image?: string | null }
export type Session = {
  user: SessionUser
  session: { id: string; activeOrganizationId?: string | null }
}
export type StoreOption = { id: string; name: string; slug: string }

declare global {
  interface Window {
    /** The session read the server's page starts before the app's code loads (shell-inline.ts). */
    __shellSession?: Promise<Response | null>
  }
}

async function getJson<T>(path: string, started?: Promise<Response | null>): Promise<T> {
  const early = started ? await started.catch(() => null) : null
  const res =
    early ??
    (await fetch(path, { credentials: 'include', headers: { accept: 'application/json' } }))
  if (!res.ok) throw new Error(`${path} answered ${res.status}`)
  return (await res.json()) as T
}

/** The page's early session read, taken once (a second caller reads it again). */
function takeEarlySession(): Promise<Response | null> | undefined {
  if (typeof window === 'undefined') return undefined
  const started = window.__shellSession
  window.__shellSession = undefined
  return started
}

/** The signed-in member, or null when signed out. */
export async function fetchSession(): Promise<Session | null> {
  const s = await getJson<Session | null>('/api/auth/get-session', takeEarlySession())
  return s?.user ? s : null
}

/** The member's stores (Better Auth organizations), for the store switcher. */
export async function fetchStores(): Promise<StoreOption[]> {
  const orgs = await getJson<StoreOption[]>('/api/auth/organization/list')
  return orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))
}
