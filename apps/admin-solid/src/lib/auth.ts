/**
 * Sign-in and the session through Better Auth's HTTP endpoints on the admin server
 * (/api/auth/*), with plain fetch: the Solid admin needs five calls, not a client library.
 */
export type Session = {
  user: { id: string; name: string; email: string; image: string | null }
  session: { activeOrganizationId?: string | null }
}

export type Store = { id: string; name: string; slug: string }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/auth${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { message?: string } | null
    throw new Error(data?.message ?? `Request failed (${res.status})`)
  }
  return (await res.json()) as T
}

export const auth = {
  session: () => call<Session | null>('/get-session'),
  stores: () => call<Store[]>('/organization/list'),
  setActiveStore: (organizationId: string) => call('/organization/set-active', { organizationId }),
  sendCode: (email: string) =>
    call('/email-otp/send-verification-otp', { email, type: 'sign-in' }),
  signIn: (email: string, otp: string) => call('/sign-in/email-otp', { email, otp }),
  signOut: () => call('/sign-out', {}),
}
