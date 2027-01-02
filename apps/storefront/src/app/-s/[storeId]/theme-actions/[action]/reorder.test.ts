import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * `POST /theme-actions/reorder` (Buy again on an account page the Rust storefront draws) against
 * the React button's server action, `reorderAction` (`lib/account-actions.ts`). Both run the real
 * `reorderToCart` (`lib/reorder.ts`) over the same fake store: compared are the cart lines added,
 * the cart cookie written, the revalidation and where the browser goes. Then the refusals the
 * route adds: another site, no Origin, a bad order number, a GET; and a signed-out post.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'

class Refused extends Error {}
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`NEXT_REDIRECT ${to}`)
  }
}

type Line = { variantId: string; quantity: number }
const state = {
  me: { id: 'cust-1' } as { id: string } | null,
  cartId: null as string | null,
  cartOpen: true,
  /** `reorderLines` per order number: only the shopper's own orders have any. */
  lines: {
    42: [
      { variantId: 'v1', quantity: 2 },
      { variantId: 'v2', quantity: 1 },
    ],
  } as Record<number, Line[]>,
  refuse: new Set<string>(),
}
const log = {
  added: [] as { cart: string; variant: string; quantity: number; market: unknown }[],
  cookie: [] as string[],
  created: 0,
  revalidated: [] as unknown[][],
  reorderFor: [] as { store: string; customer: string; number: number }[],
}

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-store-id': STORE }) }))
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => log.revalidated.push(a) }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock('@commerce/core', () => ({
  CommerceError: Refused,
  reorderLines: async (ctx: { storeId: string }, customer: string, number: number) => {
    log.reorderFor.push({ store: ctx.storeId, customer, number })
    return state.lines[number] ?? []
  },
  getCustomerOrder: async () => ({
    lines: [
      { variantId: 'v1', title: 'Claw Aquila', variantTitle: 'Black' },
      { variantId: 'v2', title: 'Glass pad', variantTitle: null },
    ],
  }),
  getCart: async () => ({ status: state.cartOpen ? 'open' : 'converted' }),
  createCart: async () => {
    log.created += 1
    return 'cart-new'
  },
  addToCart: async (
    _ctx: unknown,
    cart: string,
    variant: string,
    quantity: number,
    o: { marketId: unknown },
  ) => {
    if (state.refuse.has(variant)) throw new Refused('out of stock')
    log.added.push({ cart, variant, quantity, market: o.marketId })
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
const { reorderAction } = await import('@/lib/account-actions')

type Outcome = { status: number; location: string | null; log: typeof log }

function reset() {
  log.added = []
  log.cookie = []
  log.created = 0
  log.revalidated = []
  log.reorderFor = []
}

const snapshot = (status: number, location: string | null): Outcome => ({
  status,
  location,
  log: structuredClone(log),
})

async function viaRoute(
  number: string | null,
  headers: Record<string, string> = { origin: `https://${HOST}` },
  method: 'POST' | 'GET' = 'POST',
): Promise<Outcome> {
  reset()
  const body = new URLSearchParams()
  if (number !== null) body.set('number', number)
  const req = new Request(`https://${HOST}/theme-actions/reorder`, {
    method,
    headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    ...(method === 'POST' ? { body } : {}),
  })
  const handler = (method === 'POST' ? POST : GET) as (r: Request, c: unknown) => Promise<Response>
  const res = await handler(req, { params: Promise.resolve({ storeId: STORE, action: 'reorder' }) })
  return snapshot(res.status, res.headers.get('location'))
}

async function viaServerAction(number: number): Promise<Outcome> {
  reset()
  try {
    await reorderAction(number)
  } catch (e) {
    if (e instanceof Redirected) return snapshot(303, e.to)
    throw e
  }
  return snapshot(200, null)
}

beforeEach(() => {
  state.me = { id: 'cust-1' }
  state.cartId = null
  state.cartOpen = true
  state.refuse = new Set()
})

describe('POST /theme-actions/reorder against reorderAction', () => {
  it('puts the order back in a new cart and opens it, as the server action does', async () => {
    const action = await viaServerAction(42)
    const route = await viaRoute('42')
    expect(route).toEqual(action)
    expect(route.location).toBe('/cart')
    expect(route.log.reorderFor).toEqual([{ store: STORE, customer: 'cust-1', number: 42 }])
    expect(route.log.added.map((a) => [a.cart, a.variant, a.quantity, a.market])).toEqual([
      ['cart-new', 'v1', 2, 'market-in'],
      ['cart-new', 'v2', 1, 'market-in'],
    ])
    expect(route.log.cookie).toEqual(['cart-new'])
    expect(route.log.revalidated).toEqual([['/', 'layout']])
  })

  it('adds to the open cart without rewriting its cookie', async () => {
    state.cartId = 'cart-open'
    const action = await viaServerAction(42)
    const route = await viaRoute('42')
    expect(route).toEqual(action)
    expect(route.log.created).toBe(0)
    expect(route.log.cookie).toEqual([])
    expect(new Set(route.log.added.map((a) => a.cart))).toEqual(new Set(['cart-open']))
  })

  it('names a line the store refuses today in the cart address', async () => {
    state.refuse = new Set(['v1'])
    const action = await viaServerAction(42)
    const route = await viaRoute('42')
    expect(route).toEqual(action)
    expect(route.location).toBe('/cart?skipped=Claw+Aquila+%28Black%29')
  })

  it("goes back to the order when nothing could go in (or it is not the shopper's)", async () => {
    const action = await viaServerAction(77)
    const route = await viaRoute('77')
    expect(route).toEqual(action)
    expect(route.location).toBe('/account/orders/77?reorder=none')
    expect(route.log.added).toEqual([])
    expect(route.log.cookie).toEqual([])
  })

  it('sends a signed-out shopper to sign in, touching nothing', async () => {
    state.me = null
    const action = await viaServerAction(42)
    const route = await viaRoute('42')
    expect(route).toEqual(action)
    expect(route.location).toBe('/account/login')
    expect(route.log.reorderFor).toEqual([])
  })
})

describe('POST /theme-actions/reorder refusals', () => {
  const untouched = (o: Outcome, status: number) => {
    expect(o.status).toBe(status)
    expect(o.log.reorderFor).toEqual([])
    expect(o.log.added).toEqual([])
    expect(o.log.cookie).toEqual([])
    expect(o.log.revalidated).toEqual([])
  }

  it('refuses another site, no Origin and Origin null', async () => {
    untouched(await viaRoute('42', { origin: 'https://evil.example' }), 403)
    untouched(await viaRoute('42', {}), 403)
    untouched(await viaRoute('42', { origin: 'null' }), 403)
  })

  it('refuses an order number that is not a plain positive whole number', async () => {
    for (const bad of [null, '', '0', '-1', '1e3', '4.2', ' 42', '042', '1234567890', 'abc']) {
      untouched(await viaRoute(bad), 422)
    }
  })

  it('never reorders on a GET', async () => {
    untouched(await viaRoute('42', { origin: `https://${HOST}` }, 'GET'), 404)
  })
})
