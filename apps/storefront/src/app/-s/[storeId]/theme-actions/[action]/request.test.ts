import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The request page's offer answer and claim reply on a page the Rust storefront draws (`POST
 * /theme-actions/offer-answer`, `claim-message`, JSON for the page script). The route calls the
 * page's own server actions (`answerOfferAction`, `sendClaimMessageAction`) as they are, so every
 * check (session, rate limits, whose request it is, the message length) stays theirs: compared here
 * is what reaches them (the ids as numbers where the action takes numbers, the yes or no, the
 * message as typed), that their answer comes back as it is (nothing back is `{}`), and that a
 * `redirect()` they throw (signed out) becomes `{ location }`. Then the route's refusals reach no
 * action.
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
  offer: undefined as Outcome,
  message: { ok: true } as Outcome,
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
vi.mock('@/lib/return-request-body', () => ({}))
vi.mock('@/lib/balance-actions', () => ({}))
vi.mock('@/lib/storefront-rs/theme', () => ({}))
vi.mock('@/lib/return-actions', () => ({}))
vi.mock('@/lib/aftercare-actions', () => ({
  answerOfferAction: async (requestId: string, orderNumber: number, yes: boolean) => {
    log.calls.push(['offer-answer', requestId, orderNumber, yes])
    return run(state.offer)
  },
}))
vi.mock('@/lib/claim-message-actions', () => ({
  sendClaimMessageAction: async (input: unknown) => {
    log.calls.push(['claim-message', input])
    return run(state.message)
  },
}))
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
vi.mock('@/lib/privacy-actions', () => ({ recordConsentAction: async () => ({ ok: true }) }))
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

const REQUEST = '7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6'

beforeEach(() => {
  state.offer = undefined
  state.message = { ok: true }
})

describe("the request page's offer answer and reply call its server actions as they are", () => {
  it('passes the yes or no with the request and order number; nothing back is {}', async () => {
    const yes = await post('offer-answer', { requestId: REQUEST, orderNumber: '2441', yes: 'true' })
    expect(yes).toEqual({ status: 200, json: {} })
    expect(log.calls).toEqual([['offer-answer', REQUEST, 2441, true]])
    state.offer = { error: 'Too many attempts. Please wait a minute and try again.' }
    const no = await post('offer-answer', { requestId: REQUEST, orderNumber: '2441', yes: 'false' })
    expect(log.calls).toEqual([['offer-answer', REQUEST, 2441, false]])
    expect(no.json).toEqual(state.offer)
    // Anything but `true` is a no, as `yes === true` in the action.
    await post('offer-answer', { requestId: REQUEST, orderNumber: '2441', yes: 'yes' })
    expect(log.calls).toEqual([['offer-answer', REQUEST, 2441, false]])
  })

  it('passes the message as typed; the action trims, limits and checks it', async () => {
    const r = await post('claim-message', { claimId: REQUEST, orderNumber: '2441', requestNumber: '1012', body: '  It still clicks.\n' })
    expect(r.json).toEqual({ ok: true })
    expect(log.calls).toEqual([['claim-message', { claimId: REQUEST, orderNumber: 2441, requestNumber: 1012, body: '  It still clicks.\n' }]])
    state.message = { error: 'Please wait for the shop to answer before you write again.' }
    expect((await post('claim-message', { claimId: REQUEST, orderNumber: '2441', requestNumber: '1012', body: 'Hi' })).json).toEqual(state.message)
  })

  it('keeps a message longer than the limit long, so the action refuses it itself', async () => {
    const long = 'a'.repeat(2500)
    await post('claim-message', { claimId: REQUEST, orderNumber: '1', requestNumber: '2', body: long })
    expect((log.calls[0]?.[1] as { body: string }).body).toBe(long)
  })

  it('turns a signed-out redirect into its location', async () => {
    state.offer = { redirect: '/account/login' }
    expect((await post('offer-answer', { requestId: REQUEST, orderNumber: '1', yes: 'true' })).json).toEqual({ location: '/account/login' })
    state.message = { redirect: '/account/login' }
    expect((await post('claim-message', { claimId: REQUEST, body: 'x' })).json).toEqual({ location: '/account/login' })
  })

  it('lets any other error through, as the server action would', async () => {
    state.message = { boom: true }
    await expect(post('claim-message', { claimId: REQUEST, body: 'x' })).rejects.toThrow('db down')
  })

  it('refuses another site, no origin and a GET before any action runs', async () => {
    for (const action of ['offer-answer', 'claim-message']) {
      expect((await post(action, { requestId: REQUEST }, { origin: 'https://evil.example' })).status).toBe(403)
      expect(log.calls).toEqual([])
      expect((await post(action, { requestId: REQUEST }, {})).status).toBe(403)
      expect(log.calls).toEqual([])
      expect((await post(action, {}, { origin: `https://${HOST}` }, 'GET')).status).toBe(405)
      expect(log.calls).toEqual([])
    }
  })
})
