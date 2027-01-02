import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The "Your data" page's buttons on a page the Rust storefront draws (`POST
 * /theme-actions/data-copy`, `delete-code`, `delete-confirm`, JSON for the page script). The route
 * calls the page's own server actions (`lib/privacy-actions.ts`) as they are, so every check
 * (session, rate limit, channels, the code) stays theirs: compared here is what reaches them (the
 * code and the note as typed), that their answer comes back as it is, and that a `redirect()`
 * they throw (signed out; deletion confirmed) becomes `{ location }` with Next's own digest. Then
 * the route's refusals (another site, no origin, a GET) reach no action.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'

/** What `redirect()` throws (`next/dist/client/components/redirect.js`). */
function redirectError(url: string): Error {
  return Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url};307;` })
}

type Outcome = unknown | { redirect: string } | { boom: true }
function run(o: Outcome): unknown {
  if (o && typeof o === 'object' && 'redirect' in o) throw redirectError((o as { redirect: string }).redirect)
  if (o && typeof o === 'object' && 'boom' in o) throw new Error('db down')
  return o
}

const state = {
  me: { id: 'cust-1' } as { id: string } | null,
  copy: { ok: true } as Outcome,
  code: { ok: true, hint: 'a***@shop.in' } as Outcome,
  confirm: undefined as Outcome,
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
    throw redirectError(to)
  },
}))
vi.mock('@commerce/core', () => ({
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
vi.mock('@/lib/privacy-actions', () => ({
  recordConsentAction: async () => ({ ok: true }),
  requestDataCopyAction: async () => {
    log.calls.push(['data-copy'])
    return run(state.copy)
  },
  requestDeletionCodeAction: async () => {
    log.calls.push(['delete-code'])
    return run(state.code)
  },
  confirmDeletionAction: async (code: string, note: string) => {
    log.calls.push(['delete-confirm', code, note])
    return run(state.confirm)
  },
}))
vi.mock('@/lib/quantity-break-actions', () => ({}))
vi.mock('@/lib/recommendations-route', () => ({}))
vi.mock('@/lib/section-rendering', () => ({}))
vi.mock('@/lib/storefront-rs/cart', () => ({}))
vi.mock('@/lib/storefront-rs/account', () => ({
  accountActionFromRust: async () => state.rust,
}))


const { POST, GET } = await import('./route')

async function post(
  action: string,
  fields: Record<string, string> = {},
  headers: Record<string, string> = { origin: `https://${HOST}`, accept: 'application/json' },
  method: 'POST' | 'GET' = 'POST',
): Promise<{ status: number; json: unknown }> {
  log.calls = []
  const req = new Request(`https://${HOST}/theme-actions/${action}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    ...(method === 'POST' ? { body: new URLSearchParams(fields) } : {}),
  })
  const handler = (method === 'POST' ? POST : GET) as (r: Request, c: unknown) => Promise<Response>
  const res = await handler(req, { params: Promise.resolve({ storeId: STORE, action }) })
  const type = res.headers.get('content-type') ?? ''
  return { status: res.status, json: type.includes('json') ? await res.json() : null }
}

beforeEach(() => {
  state.copy = { ok: true }
  state.code = { ok: true, hint: 'a***@shop.in' }
  state.confirm = undefined
})

describe('the "Your data" buttons call the page\'s server actions as they are', () => {
  it('asks for a copy and answers what the action answers', async () => {
    expect(await post('data-copy')).toEqual({ status: 200, json: { ok: true } })
    expect(log.calls).toEqual([['data-copy']])
  })

  it('sends the deletion code and hands back the hint or the refusal', async () => {
    expect((await post('delete-code')).json).toEqual({ ok: true, hint: 'a***@shop.in' })
    state.code = { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' }
    expect((await post('delete-code')).json).toEqual(state.code)
    expect(log.calls).toEqual([['delete-code']])
  })

  it('passes the code and the note as typed; the action trims and checks them', async () => {
    state.confirm = { error: 'That code is not right. Check it and try again.' }
    const r = await post('delete-confirm', { code: '123456', note: '  moving abroad  ' })
    expect(log.calls).toEqual([['delete-confirm', '123456', '  moving abroad  ']])
    expect(r.json).toEqual(state.confirm)
  })

  it('turns a confirmed deletion (the action signs out, then redirects) into its location', async () => {
    state.confirm = { redirect: '/account/deleted' }
    expect((await post('delete-confirm', { code: '654321', note: '' })).json).toEqual({
      location: '/account/deleted',
    })
  })

  it('turns a signed-out redirect into sign in, with its return path', async () => {
    state.copy = { redirect: '/account/login?return_to=/account/privacy' }
    expect((await post('data-copy')).json).toEqual({ location: '/account/login?return_to=/account/privacy' })
    state.code = { redirect: '/account/login?return_to=/account/privacy' }
    expect((await post('delete-code')).json).toEqual({ location: '/account/login?return_to=/account/privacy' })
  })

  it('lets any other error through, as the server action would', async () => {
    state.copy = { boom: true }
    await expect(post('data-copy')).rejects.toThrow('db down')
  })

  it('refuses another site, no origin and a GET before any action runs', async () => {
    for (const action of ['data-copy', 'delete-code', 'delete-confirm']) {
      expect((await post(action, { code: '123456' }, { origin: 'https://evil.example' })).status).toBe(403)
      expect((await post(action, { code: '123456' }, {})).status).toBe(403)
      expect(log.calls).toEqual([])
      expect((await post(action, {}, { origin: `https://${HOST}` }, 'GET')).status).toBe(405)
      expect(log.calls).toEqual([])
    }
    expect(log.calls).toEqual([])
  })
})
