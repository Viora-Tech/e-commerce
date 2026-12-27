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

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'include', headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path} answered ${res.status}`)
  return (await res.json()) as T
}

/** The signed-in member, or null when signed out. */
export async function fetchSession(): Promise<Session | null> {
  const s = await getJson<Session | null>('/api/auth/get-session')
  return s?.user ? s : null
}

/** The member's stores (Better Auth organizations), for the store switcher. */
export async function fetchStores(): Promise<StoreOption[]> {
  const orgs = await getJson<StoreOption[]>('/api/auth/organization/list')
  return orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))
}
