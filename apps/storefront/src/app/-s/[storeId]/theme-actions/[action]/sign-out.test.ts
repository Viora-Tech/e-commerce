import { RequestCookies, ResponseCookies } from 'next/dist/compiled/@edge-runtime/cookies'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * `POST /theme-actions/sign-out` (the Sign out button of an account page the Rust storefront
 * draws) against the React button's server action it stands in for, `signOutAction`
 * (`lib/account-actions.ts`). Both run in the same fake request scope: the real
 * `clearCustomerToken` / `readCustomerToken` (`lib/customer-session.ts`) on Next's own cookie
 * classes, so the Set-Cookie lines compared are the ones Next would send. Compared: which session
 * is revoked in which store, every Set-Cookie line, the revalidation and where the browser goes.
 * Then the refusals the route adds: another site, no Origin, a GET.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'

/** The request being handled and what the handler wrote, as Next's request store holds them. */
const scope = {
  request: new Headers(),
  response: new Headers(),
}
const revoked: { storeId: string; token: string; tx: unknown }[] = []
const inStoreCalls: string[] = []

vi.mock('next/headers', () => ({
  headers: async () => scope.request,
  cookies: async () => {
    const read = new RequestCookies(scope.request)
    const write = new ResponseCookies(scope.response)
    return {
      get: (name: string) => read.get(name),
      set: (...args: Parameters<ResponseCookies['set']>) => write.set(...args),
      delete: (name: string) => write.delete(name),
    }
  },
}))
const revalidatePath = vi.fn()
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
/** Next's `redirect` throws; the server action's form post then answers 303 to that place. */
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`NEXT_REDIRECT ${to}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock('@commerce/core', () => ({
  revokeCustomerSession: async (ctx: { storeId: string; tx: unknown }, token: string) => {
    revoked.push({ storeId: ctx.storeId, token, tx: ctx.tx })
  },
  customerForSession: async () => null,
  safeNextPath: (p: unknown) => p,
  resolveThemeVariantId: async () => null,
}))
vi.mock('@commerce/core/registries', () => ({ registriesForStore: () => ({}) }))
vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret', loadEnv: () => ({}) }))
vi.mock('@/lib/store-context', () => ({
  inStore: async (id: string, fn: (tx: unknown) => unknown) => {
    inStoreCalls.push(id)
    return fn({ store: id })
  },
}))
vi.mock('@/lib/request-log', () => ({ withEvlog: (fn: unknown) => fn }))
// Everything else either file imports and sign-out never reaches.
vi.mock('@/data/account', () => ({ accountContent: {} }))
vi.mock('@/lib/affiliate-link', () => ({}))
vi.mock('@/lib/cart-cookie', () => ({}))
vi.mock('@/lib/dev-otp', () => ({}))
vi.mock('@/lib/market-catalog', () => ({}))
vi.mock('@/lib/rate-limit', () => ({}))
vi.mock('@/lib/shopper-login', () => ({}))
vi.mock('@/lib/account-review-actions', () => ({}))
vi.mock('@/lib/self-service-actions', () => ({}))
vi.mock('@/lib/return-actions', () => ({}))
vi.mock('@/lib/claim-message-actions', () => ({}))
vi.mock('@/lib/aftercare-actions', () => ({}))
vi.mock('@/lib/return-request-body', () => ({}))
vi.mock('@/lib/balance-actions', () => ({}))
vi.mock('@/lib/buy-now', () => ({}))
vi.mock('@/lib/cart-actions', () => ({}))
vi.mock('@/lib/cart-refusal', () => ({}))
vi.mock('@/lib/cart-upsell-actions', () => ({ cartUpsellDrawerAction: async () => null }))
vi.mock('@/lib/contact-actions', () => ({}))
vi.mock('@/lib/discount-actions', () => ({}))
vi.mock('@/lib/hono-island/actions', () => ({ islandAction: async () => null }))
vi.mock('@/lib/same-origin-json', () => ({ sameOrigin: () => false }))
vi.mock('@/lib/liquid-editor-sections', () => ({}))
vi.mock('@/lib/liquid-shim', () => ({ CART_REFUSED_COOKIE: 'x' }))
vi.mock('@/lib/liquid-static-section', () => ({}))
vi.mock('@/lib/market-pricing', () => ({}))
vi.mock('@/lib/market-switch', () => ({}))
vi.mock('@/lib/newsletter-actions', () => ({}))
// The emailed-link pages' plain forms (their own tests: `lib/plain-form-actions.test.ts`).
vi.mock('@/lib/plain-form-actions', () => ({
  PLAIN_FORM_ACTIONS: new Set<string>(),
  plainFormAction: async () => null,
}))
// The address book's plain forms (their own test: `address.test.ts`).
vi.mock('@/lib/account-form-actions', () => ({
  ACCOUNT_FORM_ACTIONS: new Set<string>(),
  ACCOUNT_JSON_ACTIONS: new Set<string>(),
  accountFormAction: async () => null,
  accountJsonAction: async () => null,
}))
vi.mock('@/lib/privacy-actions', () => ({}))
vi.mock('@/lib/quantity-break-actions', () => ({}))
vi.mock('@/lib/recommendations-route', () => ({}))
vi.mock('@/lib/section-rendering', () => ({}))
vi.mock('@/lib/storefront-rs/cart', () => ({}))
vi.mock('@/lib/storefront-rs/theme', () => ({}))

const { POST, GET } = await import('./route')
const { signOutAction } = await import('@/lib/account-actions')

type Outcome = {
  status: number | null
  location: string | null
  cookies: string[]
  revoked: typeof revoked
  stores: string[]
  revalidated: unknown[][]
}

function reset(cookie: string, extra: Record<string, string> = {}) {
  scope.request = new Headers({ host: HOST, 'x-store-id': STORE, cookie, ...extra })
  scope.response = new Headers()
  revoked.length = 0
  inStoreCalls.length = 0
  revalidatePath.mockClear()
}

function outcome(status: number | null, location: string | null): Outcome {
  return {
    status,
    location,
    cookies: scope.response.getSetCookie(),
    revoked: [...revoked],
    stores: [...inStoreCalls],
    revalidated: revalidatePath.mock.calls.map((c) => [...c]),
  }
}

const ctx = { params: Promise.resolve({ storeId: STORE, action: 'sign-out' }) }

async function viaRoute(
  cookie: string,
  headers: Record<string, string> = { origin: `https://${HOST}` },
  method: 'POST' | 'GET' = 'POST',
): Promise<Outcome> {
  reset(cookie)
  const req = new Request(`https://${HOST}/theme-actions/sign-out`, {
    method,
    headers: { host: HOST, cookie, ...headers },
  })
  const handler = (method === 'POST' ? POST : GET) as (
    r: Request,
    c: typeof ctx,
  ) => Promise<Response>
  const res = await handler(req, {
    params: Promise.resolve({ storeId: STORE, action: 'sign-out' }),
  })
  return outcome(res.status, res.headers.get('location'))
}

async function viaServerAction(cookie: string): Promise<Outcome> {
  reset(cookie, { origin: `https://${HOST}` })
  try {
    await signOutAction()
  } catch (e) {
    if (e instanceof Redirected) return outcome(303, e.to)
    throw e
  }
  return outcome(null, null)
}

beforeEach(() => reset(''))

describe('POST /theme-actions/sign-out against signOutAction', () => {
  it('signs a same-origin post out exactly as the server action does', async () => {
    const cookie = 'wc_customer=tok-123; other=keep'
    const action = await viaServerAction(cookie)
    const route = await viaRoute(cookie)
    expect(route).toEqual(action)
    expect(route.status).toBe(303)
    expect(route.location).toBe('/')
    expect(route.revoked).toEqual([{ storeId: STORE, token: 'tok-123', tx: { store: STORE } }])
    expect(route.stores).toEqual([STORE])
    expect(route.revalidated).toEqual([['/', 'layout']])
    // Both cookies, host-only (no Domain), at the path they were written with, expired.
    expect(route.cookies).toEqual([
      'wc_customer=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'wc_staff_as=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ])
    // Never touches the shopper's other cookies (the cart, the consent answer).
    expect(route.cookies.some((c) => c.startsWith('other='))).toBe(false)
  })

  it('clears the staff "signed in as" cookie as the server action does', async () => {
    const cookie = 'wc_customer=tok-staff; wc_staff_as=1'
    const action = await viaServerAction(cookie)
    const route = await viaRoute(cookie)
    expect(route).toEqual(action)
    expect(route.cookies.find((c) => c.startsWith('wc_staff_as='))).toBe(
      'wc_staff_as=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    )
    expect(route.revoked.map((r) => r.token)).toEqual(['tok-staff'])
  })

  it('is harmless with no session: nothing revoked, cookies cleared, home', async () => {
    const action = await viaServerAction('')
    const route = await viaRoute('')
    expect(route).toEqual(action)
    expect(route.revoked).toEqual([])
    expect(route.stores).toEqual([])
    expect(route.status).toBe(303)
    expect(route.location).toBe('/')
  })

  it('accepts the forwarded host Next itself compares the Origin with', async () => {
    const route = await viaRoute('wc_customer=tok-fwd', {
      origin: `https://${HOST}`,
      host: 'localhost:3000',
      'x-forwarded-host': HOST,
    })
    expect(route.status).toBe(303)
    expect(route.revoked.map((r) => r.token)).toEqual(['tok-fwd'])
  })
})

describe('POST /theme-actions/sign-out refusals', () => {
  const untouched = (o: Outcome) => {
    expect(o.status).toBe(403)
    expect(o.revoked).toEqual([])
    expect(o.stores).toEqual([])
    expect(o.cookies).toEqual([])
    expect(o.revalidated).toEqual([])
  }

  it('refuses a post from another site', async () => {
    untouched(await viaRoute('wc_customer=tok-1', { origin: 'https://evil.example' }))
  })

  it('refuses another site that names this host as a sub-domain or a port', async () => {
    untouched(await viaRoute('wc_customer=tok-1', { origin: `https://${HOST}.evil.example` }))
    untouched(await viaRoute('wc_customer=tok-1', { origin: `https://${HOST}:8443` }))
  })

  it('refuses a post with no Origin (stricter than Next, which only warns)', async () => {
    untouched(await viaRoute('wc_customer=tok-1', {}))
  })

  it('refuses a sandboxed page (Origin null) and a broken Origin', async () => {
    untouched(await viaRoute('wc_customer=tok-1', { origin: 'null' }))
    untouched(await viaRoute('wc_customer=tok-1', { origin: '::not a url' }))
  })

  it('never signs out on a GET (a link or a prefetch)', async () => {
    const o = await viaRoute('wc_customer=tok-1', { origin: `https://${HOST}` }, 'GET')
    expect(o.status).toBe(404)
    expect(o.revoked).toEqual([])
    expect(o.cookies).toEqual([])
    expect(o.revalidated).toEqual([])
  })
})
