import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The Profile form on a page the Rust storefront draws (`POST /theme-actions/profile-save`, JSON
 * for the page script) against the React form's server action (`saveProfileAction`,
 * `lib/account-actions.ts`). Both run `saveShopperProfile` (`lib/account-answers.ts`) over the same
 * fake core: compared are the core calls (store, shopper, input, secret), the revalidation and the
 * answer. Then the route's own refusals (another site, a GET) and a signed-out post.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'

class Redirected extends Error {
  constructor(readonly to: string) {
    super(`NEXT_REDIRECT ${to}`)
  }
}

const state = {
  me: { id: 'cust-1' } as { id: string } | null,
  result: { ok: true } as { ok: true } | { ok: false; errors: Record<string, string> },
  rust: null as Response | null,
  cartId: null as string | null,
}
const log = {
  calls: [] as unknown[][],
  revalidated: [] as unknown[][],
  cookie: [] as string[],
}

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-store-id': STORE }) }))
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => log.revalidated.push(a) }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock('@commerce/core', () => ({
  updateProfile: async (ctx: { storeId: string }, customer: string, input: unknown, secret: string) => {
    log.calls.push(['profile', ctx.storeId, customer, input, secret])
    return state.result
  },
  resolveThemeVariantId: async () => null,
  revokeCustomerSession: async () => {},
}))
vi.mock('@commerce/core/registries', () => ({ registriesForStore: () => ({}) }))
vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret', loadEnv: () => ({}) }))
vi.mock('@/lib/customer-session', () => ({
  currentCustomer: async () => state.me,
  readCustomerToken: async () => null,
  clearCustomerToken: async () => {},
  writeCustomerToken: async () => {},
  safeReturnTo: (p: unknown) => p,
}))
vi.mock('@/lib/cart-cookie', () => ({
  readCartId: async () => state.cartId,
  writeCartId: async (id: string) => {
    log.cookie.push(id)
  },
}))
vi.mock('@/lib/market-catalog', () => ({ requestMarketId: async () => 'market-in' }))
vi.mock('@/lib/store-context', () => ({
  inStore: async (_id: string, fn: (tx: unknown) => unknown) => fn({}),
}))
vi.mock('@/lib/request-log', () => ({ withEvlog: (fn: unknown) => fn }))
vi.mock('@/data/account', () => ({ accountContent: {} }))
vi.mock('@/lib/affiliate-link', () => ({}))
vi.mock('@/lib/dev-otp', () => ({}))
vi.mock('@/lib/rate-limit', () => ({}))
vi.mock('@/lib/shopper-login', () => ({}))
vi.mock('@/lib/account-review-actions', () => ({}))
vi.mock('@/lib/self-service-actions', () => ({}))
vi.mock('@/lib/balance-actions', () => ({}))
vi.mock('@/lib/storefront-rs/theme', () => ({}))
vi.mock('@/lib/return-actions', () => ({}))
vi.mock('@/lib/claim-message-actions', () => ({}))
vi.mock('@/lib/aftercare-actions', () => ({}))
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
vi.mock('@/lib/privacy-actions', () => ({}))
vi.mock('@/lib/quantity-break-actions', () => ({}))
vi.mock('@/lib/recommendations-route', () => ({}))
vi.mock('@/lib/section-rendering', () => ({}))
vi.mock('@/lib/storefront-rs/cart', () => ({}))
vi.mock('@/lib/storefront-rs/account', () => ({
  accountActionFromRust: async () => state.rust,
}))


const { POST, GET } = await import('./route')
const { saveProfileAction } = await import('@/lib/account-actions')

type Outcome = { status: number; json: unknown; log: typeof log }

function reset() {
  log.calls = []
  log.revalidated = []
}

async function viaRoute(
  fields: Record<string, string>,
  headers: Record<string, string> = { origin: `https://${HOST}`, accept: 'application/json' },
  method: 'POST' | 'GET' = 'POST',
): Promise<Outcome> {
  reset()
  const action = 'profile-save'
  const req = new Request(`https://${HOST}/theme-actions/${action}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    ...(method === 'POST' ? { body: new URLSearchParams(fields) } : {}),
  })
  const handler = (method === 'POST' ? POST : GET) as (r: Request, c: unknown) => Promise<Response>
  const res = await handler(req, { params: Promise.resolve({ storeId: STORE, action }) })
  const type = res.headers.get('content-type') ?? ''
  const json = type.includes('json') ? await res.json() : null
  return { status: res.status, json, log: structuredClone(log) }
}

async function viaAction(run: () => Promise<unknown>): Promise<{ result: unknown; log: typeof log }> {
  reset()
  try {
    const result = await run()
    return { result, log: structuredClone(log) }
  } catch (e) {
    if (e instanceof Redirected) return { result: `redirect ${e.to}`, log: structuredClone(log) }
    throw e
  }
}

/** What `ProfileForm` sends, and the same as the page script posts it. */
const input = {
  name: 'Asha Rao',
  phone: '+919876543210',
  acceptsMarketing: true,
  acceptsWhatsapp: false,
  acceptsSms: true,
}
const posted = {
  name: 'Asha Rao',
  phone: '+919876543210',
  acceptsMarketing: 'true',
  acceptsWhatsapp: 'false',
  acceptsSms: 'true',
}

beforeEach(() => {
  state.me = { id: 'cust-1' }
  state.result = { ok: true }
})

describe('the Profile form script against the server action', () => {
  it('saves with the same call, revalidation and answer', async () => {
    const action = await viaAction(() => saveProfileAction(input))
    const route = await viaRoute(posted)
    expect(route.log).toEqual(action.log)
    expect(route.log.calls).toEqual([['profile', STORE, 'cust-1', input, 'secret']])
    expect(route.log.revalidated).toEqual([['/account', 'layout']])
    expect(route.json).toEqual(action.result)
    expect(route.json).toEqual({ ok: true })
  })

  it('sends empty fields and offers off as the form does', async () => {
    const off = { name: '', phone: '', acceptsMarketing: false, acceptsWhatsapp: false, acceptsSms: false }
    const action = await viaAction(() => saveProfileAction(off))
    const route = await viaRoute({ name: '', phone: '', acceptsMarketing: 'false', acceptsWhatsapp: 'false', acceptsSms: 'false' })
    expect(route.log).toEqual(action.log)
  })

  it('answers field errors the same way and revalidates nothing', async () => {
    state.result = { ok: false, errors: { phone: 'Enter a ten digit mobile number' } }
    const action = await viaAction(() => saveProfileAction({ ...input, phone: '+9112' }))
    const route = await viaRoute({ ...posted, phone: '+9112' })
    expect(route.log).toEqual(action.log)
    expect(route.json).toEqual(state.result)
    expect(route.log.revalidated).toEqual([])
  })

  it('sends a signed-out post to sign in, as `me()` does, and writes nothing', async () => {
    state.me = null
    const action = await viaAction(() => saveProfileAction(input))
    const route = await viaRoute(posted)
    expect(action.result).toBe('redirect /account/login')
    expect(route.json).toEqual({ ok: false, location: '/account/login' })
    expect(route.log.calls).toEqual([])
  })

  it('refuses another site, no origin and a GET', async () => {
    expect((await viaRoute(posted, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await viaRoute(posted, {})).status).toBe(403)
    expect((await viaRoute({}, { origin: `https://${HOST}` }, 'GET')).status).toBe(405)
    expect(log.calls).toEqual([])
  })
})
