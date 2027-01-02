import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The address book's plain forms (`POST /theme-actions/address-save`, `address-delete`,
 * `address-default`: the Addresses page the Rust storefront draws, and the React form's own
 * `action`) against the React page's server actions (`saveAddressAction`, `deleteAddressAction`,
 * `defaultAddressAction`, `lib/account-actions.ts`). Both run `lib/account-answers.ts` over the same
 * fake core: compared are the core calls (store, shopper, address, input), the revalidation and
 * the answer. Then what the route adds: field names as the form posts them, the JSON answer for the
 * page script, errors back to the open form, refusals (another site, a bad id, a GET), a signed-out
 * post, and Rust's answer used when it gives one.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'
const ADDR = '01a2a000-0000-7000-8000-000000000002'

class Redirected extends Error {
  constructor(readonly to: string) {
    super(`NEXT_REDIRECT ${to}`)
  }
}

const state = {
  me: { id: 'cust-1' } as { id: string } | null,
  result: { ok: true, id: ADDR } as { ok: true; id: string } | { ok: false; errors: Record<string, string> },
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
  createAddress: async (ctx: { storeId: string }, customer: string, input: unknown) => {
    log.calls.push(['create', ctx.storeId, customer, input])
    return state.result
  },
  updateAddress: async (ctx: { storeId: string }, customer: string, id: string, input: unknown) => {
    log.calls.push(['update', ctx.storeId, customer, id, input])
    return state.result
  },
  deleteAddress: async (ctx: { storeId: string }, customer: string, id: string) => {
    log.calls.push(['delete', ctx.storeId, customer, id])
    return true
  },
  setDefaultAddress: async (ctx: { storeId: string }, customer: string, id: string) => {
    log.calls.push(['default', ctx.storeId, customer, id])
    return true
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
vi.mock('@/lib/privacy-actions', () => ({}))
vi.mock('@/lib/quantity-break-actions', () => ({}))
vi.mock('@/lib/recommendations-route', () => ({}))
vi.mock('@/lib/section-rendering', () => ({}))
vi.mock('@/lib/storefront-rs/cart', () => ({}))
vi.mock('@/lib/storefront-rs/theme', () => ({}))
vi.mock('@/lib/storefront-rs/account', () => ({
  accountActionFromRust: async () => state.rust,
}))


const { POST, GET } = await import('./route')
const { saveAddressAction, deleteAddressAction, defaultAddressAction } = await import(
  '@/lib/account-actions'
)

type Outcome = { status: number; location: string | null; json: unknown; log: typeof log }

function reset() {
  log.calls = []
  log.revalidated = []
}

async function viaRoute(
  action: string,
  fields: Record<string, string>,
  headers: Record<string, string> = { origin: `https://${HOST}` },
  method: 'POST' | 'GET' = 'POST',
): Promise<Outcome> {
  reset()
  const req = new Request(`https://${HOST}/theme-actions/${action}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    ...(method === 'POST' ? { body: new URLSearchParams(fields) } : {}),
  })
  const handler = (method === 'POST' ? POST : GET) as (r: Request, c: unknown) => Promise<Response>
  const res = await handler(req, { params: Promise.resolve({ storeId: STORE, action }) })
  const type = res.headers.get('content-type') ?? ''
  const json = type.includes('json') ? await res.json() : null
  return { status: res.status, location: res.headers.get('location'), json, log: structuredClone(log) }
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

/** What the React form sends: its inputs are named by their ids. */
function posted(id: string, v: Record<string, string>, isDefault: boolean): Record<string, string> {
  const p = `address-${id || 'new'}`
  const out: Record<string, string> = { id }
  for (const [k, value] of Object.entries(v)) out[`${p}-${k === 'stateCode' ? 'state' : k}`] = value
  if (isDefault) out.isDefault = 'true'
  return out
}

const values = {
  name: 'Asha Rao',
  phone: '9876543210',
  line1: '14, MG Road',
  line2: '',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560001',
}

beforeEach(() => {
  state.me = { id: 'cust-1' }
  state.result = { ok: true, id: ADDR }
  state.rust = null
})

describe('the address book plain forms against the server actions', () => {
  it('adds an address with the same input and revalidation', async () => {
    const action = await viaAction(() => saveAddressAction(null, { ...values, isDefault: true }))
    const route = await viaRoute('address-save', posted('', values, true))
    expect(route.log).toEqual(action.log)
    expect(action.result).toEqual({ ok: true })
    expect(route.log.calls).toEqual([['create', STORE, 'cust-1', { ...values, isDefault: true }]])
    expect(route.log.revalidated).toEqual([['/account/addresses']])
    expect([route.status, route.location]).toEqual([303, '/account/addresses'])
  })

  it('edits one, the default switch left off', async () => {
    const action = await viaAction(() => saveAddressAction(ADDR, { ...values, isDefault: false }))
    const route = await viaRoute('address-save', posted(ADDR, values, false))
    expect(route.log).toEqual(action.log)
    expect(route.log.calls[0]?.slice(0, 4)).toEqual(['update', STORE, 'cust-1', ADDR])
  })

  it('answers the page script in JSON, errors included, and sends the plain form back to it', async () => {
    state.result = { ok: false, errors: { pincode: 'Enter a six digit PIN code' } }
    const action = await viaAction(() => saveAddressAction(ADDR, { ...values, isDefault: false }))
    const json = await viaRoute('address-save', posted(ADDR, values, false), {
      origin: `https://${HOST}`,
      accept: 'application/json',
    })
    expect(action.result).toEqual(state.result)
    expect(json.log).toEqual(action.log)
    expect(json.json).toEqual({
      location: `/account/addresses?edit=${ADDR}`,
      ok: false,
      errors: { pincode: 'Enter a six digit PIN code' },
    })
    const plain = await viaRoute('address-save', posted('', values, false))
    expect([plain.status, plain.location]).toEqual([303, '/account/addresses?edit=new'])
    expect(plain.log.revalidated).toEqual([])
  })

  it('deletes and sets the default as the server actions do', async () => {
    for (const [name, run] of [
      ['address-delete', () => deleteAddressAction(ADDR)],
      ['address-default', () => defaultAddressAction(ADDR)],
    ] as const) {
      const action = await viaAction(run)
      const route = await viaRoute(name, { id: ADDR }, { origin: `https://${HOST}`, accept: 'application/json' })
      expect(route.log).toEqual(action.log)
      expect(route.json).toEqual({ location: '/account/addresses', ok: true })
    }
  })

  it('sends a signed-out post to sign in, as `me()` does, and writes nothing', async () => {
    state.me = null
    const action = await viaAction(() => deleteAddressAction(ADDR))
    const route = await viaRoute('address-delete', { id: ADDR })
    expect(action.result).toBe('redirect /account/login')
    expect([route.status, route.location, route.log.calls]).toEqual([303, '/account/login', []])
  })

  it('refuses another site, a missing or bad id, and a GET', async () => {
    expect((await viaRoute('address-delete', { id: ADDR }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await viaRoute('address-delete', { id: ADDR }, {})).status).toBe(403)
    expect((await viaRoute('address-delete', {})).status).toBe(422)
    expect((await viaRoute('address-default', { id: 'nope' })).status).toBe(422)
    expect((await viaRoute('address-save', posted('x1', values, false))).status).toBe(422)
    expect((await viaRoute('address-save', {}, { origin: `https://${HOST}` }, 'GET')).status).toBe(405)
    expect(log.calls).toEqual([])
  })

  it("uses Rust's answer when it gives one, and revalidates after a success", async () => {
    state.rust = new Response(null, { status: 303, headers: { location: '/account/addresses' } })
    const route = await viaRoute('address-default', { id: ADDR })
    expect([route.status, route.location, route.log.calls]).toEqual([303, '/account/addresses', []])
    expect(route.log.revalidated).toEqual([['/account/addresses']])
  })
})
