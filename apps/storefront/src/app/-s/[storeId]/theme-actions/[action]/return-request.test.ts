import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * `POST /theme-actions/return-photo`, `/return-request`, `/exchange-request`, `/claim-video` and
 * `/warranty-request`: the return, exchange and warranty claim forms on account pages the Rust
 * storefront draws (`render/account/return_form.js`, `exchange_form.js`, `warranty_form.js`).
 * They call the React forms' own server actions (`uploadReturnPhotoAction`, `submitReturnAction`,
 * `submitExchangeAction`, `startClaimVideoAction`, `submitWarrantyAction`, faked here: their rules
 * have their own tests) with what the scripts post, read by the real body readers
 * (`lib/return-request-body.ts`). Compared: what reaches the action and the JSON answer. Then the refusals the
 * route adds: another site, no Origin, a body of the wrong shape.
 */

const STORE = '0b6c2f4e-7d1a-4c3b-9e8f-1a2b3c4d5e6f'
const HOST = 'shop.example.in'
const LINE = '01a2a000-0000-7000-8000-000000000002'
const VARIANT = '01a2a000-0000-7000-8000-00000000000a'
const ADDRESS = '01a2a000-0000-7000-8000-00000000000b'

class Redirected extends Error {
  readonly digest: string
  constructor(readonly to: string) {
    super('NEXT_REDIRECT')
    this.digest = `NEXT_REDIRECT;replace;${to};307;`
  }
}

const state = {
  upload: { ok: true, url: 'https://cdn.shop.in/r/1.jpg' } as
    | { ok: true; url: string }
    | { ok: false; error: string },
  submit: null as { error: string } | null,
  exchange: null as { error: string; soldOut?: string } | null,
  claim: null as { error: string } | null,
  signedOut: false,
}
const log = {
  uploads: [] as (File | null)[],
  submits: [] as unknown[],
  exchanges: [] as unknown[],
  claims: [] as unknown[],
  videos: [] as unknown[],
}

vi.mock('@/lib/return-actions', () => ({
  uploadReturnPhotoAction: async (form: FormData) => {
    if (state.signedOut) throw new Redirected('/account/login')
    const f = form.get('photo')
    log.uploads.push(f instanceof File ? f : null)
    return state.upload
  },
  submitReturnAction: async (input: { orderNumber: number }) => {
    if (state.signedOut) throw new Redirected('/account/login')
    log.submits.push(input)
    if (state.submit) return state.submit
    throw new Redirected(`/account/orders/${input.orderNumber}?return=sent`)
  },
}))
vi.mock('@/lib/claim-message-actions', () => ({}))
vi.mock('@/lib/aftercare-actions', () => ({
  submitExchangeAction: async (input: { orderNumber: number }) => {
    if (state.signedOut) throw new Redirected('/account/login')
    log.exchanges.push(input)
    if (state.exchange) return state.exchange
    throw new Redirected(`/account/orders/${input.orderNumber}/requests/14?sent=1`)
  },
  submitWarrantyAction: async (input: { orderNumber: number }) => {
    if (state.signedOut) throw new Redirected('/account/login')
    log.claims.push(input)
    if (state.claim) return state.claim
    throw new Redirected(`/account/orders/${input.orderNumber}/requests/15?sent=1`)
  },
  startClaimVideoAction: async (file: { type: string; size: number }) => {
    log.videos.push(file)
    return { ok: true, url: 'https://cdn.shop.in/c/v.mp4', upload: { url: 'https://s3/put', method: 'PUT', headers: {} } }
  },
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-store-id': STORE }) }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@commerce/core', () => ({
  resolveThemeVariantId: async () => null,
  revokeCustomerSession: async () => {},
}))
vi.mock('@/lib/customer-session', () => ({
  currentCustomer: async () => null,
  readCustomerToken: async () => null,
  clearCustomerToken: async () => {},
}))
vi.mock('@/lib/store-context', () => ({
  inStore: async (_id: string, fn: (tx: unknown) => unknown) => fn({}),
}))
vi.mock('@/lib/request-log', () => ({ withEvlog: (fn: unknown) => fn }))
vi.mock('@/lib/account-review-actions', () => ({}))
vi.mock('@/lib/self-service-actions', () => ({}))
vi.mock('@/lib/balance-actions', () => ({}))
vi.mock('@/lib/storefront-rs/theme', () => ({}))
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
vi.mock('@/lib/plain-form-actions', () => ({
  PLAIN_FORM_ACTIONS: new Set<string>(),
  plainFormAction: async () => null,
}))
vi.mock('@/lib/account-form-actions', () => ({
  ACCOUNT_FORM_ACTIONS: new Set<string>(),
  accountFormAction: async () => null,
}))
vi.mock('@/lib/privacy-actions', () => ({}))
vi.mock('@/lib/quantity-break-actions', () => ({}))
vi.mock('@/lib/recommendations-route', () => ({}))
vi.mock('@/lib/reorder', () => ({}))
vi.mock('@/lib/section-rendering', () => ({}))
vi.mock('@/lib/storefront-rs/cart', () => ({}))

const { POST } = await import('./route')

const SAME = { origin: `https://${HOST}` }

async function post(action: string, body: BodyInit, headers: Record<string, string> = SAME) {
  const req = new Request(`https://${HOST}/theme-actions/${action}`, {
    method: 'POST',
    headers: { host: HOST, ...headers },
    body,
  })
  const res = await (POST as (r: Request, c: unknown) => Promise<Response>)(req, {
    params: Promise.resolve({ storeId: STORE, action }),
  })
  const type = res.headers.get('content-type') ?? ''
  return { status: res.status, json: type.includes('json') ? await res.json() : null }
}

const request = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    orderNumber: 2441,
    lines: [{ orderLineId: LINE, quantity: 2 }],
    reason: 'custom:Too loud',
    note: 'The left button clicks twice.',
    photos: ['https://cdn.shop.in/r/1.jpg'],
    preference: 'exchange',
    exchange: [{ orderLineId: LINE, variantId: 'v9' }],
    ...over,
  })

beforeEach(() => {
  state.upload = { ok: true, url: 'https://cdn.shop.in/r/1.jpg' }
  state.submit = null
  state.exchange = null
  state.claim = null
  state.signedOut = false
  log.uploads = []
  log.submits = []
  log.exchanges = []
  log.claims = []
  log.videos = []
})

describe('POST /theme-actions/return-request', () => {
  it('hands submitReturnAction the request and answers where it sends the shopper', async () => {
    const r = await post('return-request', request(), { ...SAME, 'content-type': 'application/json' })
    expect(r).toEqual({ status: 200, json: { ok: true, to: '/account/orders/2441?return=sent' } })
    // A money-back return, as the account form asks: the script cannot ask for a swap here.
    expect(log.submits).toEqual([
      {
        orderNumber: 2441,
        lines: [{ orderLineId: LINE, quantity: 2 }],
        reason: 'custom:Too loud',
        note: 'The left button clicks twice.',
        photos: ['https://cdn.shop.in/r/1.jpg'],
        preference: 'refund',
        exchange: [],
      },
    ])
  })

  it("answers the action's refusal as the form shows it", async () => {
    state.submit = { error: 'Add at least 1 photo of the item.' }
    const r = await post('return-request', request({ photos: [] }))
    expect(r.json).toEqual({ ok: false, error: 'Add at least 1 photo of the item.' })
  })

  it('sends a signed-out shopper to sign in', async () => {
    state.signedOut = true
    expect((await post('return-request', request())).json).toEqual({ ok: true, to: '/account/login' })
  })

  it('refuses another site and a post with no Origin, without calling the action', async () => {
    expect((await post('return-request', request(), { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post('return-request', request(), {})).status).toBe(403)
    expect(log.submits).toEqual([])
  })

  it('refuses a body of the wrong shape, without calling the action', async () => {
    const bad = [
      'not json',
      request({ orderNumber: '2441' }),
      request({ orderNumber: 0 }),
      request({ lines: [{ orderLineId: 'l1; drop', quantity: 1 }] }),
      request({ lines: [{ orderLineId: LINE, quantity: 1.5 }] }),
      request({ photos: ['a', 'b', 'c', 'd'] }),
      request({ reason: 7 }),
      request({ note: 'x'.repeat(5001) }),
    ]
    for (const body of bad) {
      expect((await post('return-request', body)).json).toEqual({
        ok: false,
        error: 'Something went wrong. Please try again.',
      })
    }
    expect(log.submits).toEqual([])
  })
})

describe('POST /theme-actions/return-photo', () => {
  it('hands uploadReturnPhotoAction the picked file and answers as it does', async () => {
    const form = new FormData()
    form.set('photo', new File([new Uint8Array([1, 2, 3])], 'a.jpg', { type: 'image/jpeg' }))
    const r = await post('return-photo', form)
    expect(r).toEqual({ status: 200, json: { ok: true, url: 'https://cdn.shop.in/r/1.jpg' } })
    expect(log.uploads.map((f) => [f?.name, f?.type, f?.size])).toEqual([['a.jpg', 'image/jpeg', 3]])
    state.upload = { ok: false, error: 'Each photo must be under 2 MB.' }
    expect((await post('return-photo', form)).json).toEqual({ ok: false, error: 'Each photo must be under 2 MB.' })
  })

  it('refuses another site, and says a signed-out upload failed', async () => {
    const form = new FormData()
    form.set('photo', new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }))
    expect((await post('return-photo', form, { origin: 'https://evil.example' })).status).toBe(403)
    state.signedOut = true
    expect((await post('return-photo', form)).json).toEqual({
      ok: false,
      error: 'The photo could not be uploaded. Please try again.',
      to: '/account/login',
    })
    expect(log.uploads).toEqual([])
  })
})

const exchange = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    orderNumber: 2441,
    orderLineId: LINE,
    quantity: 2,
    variantId: VARIANT,
    wantedPickup: 'customer',
    addressId: ADDRESS,
    ...over,
  })

describe('POST /theme-actions/exchange-request', () => {
  it("hands submitExchangeAction the swap and answers the request's page", async () => {
    const r = await post('exchange-request', exchange({ note: 'ignored' }))
    expect(r).toEqual({ status: 200, json: { ok: true, to: '/account/orders/2441/requests/14?sent=1' } })
    // No note: the account form has none.
    expect(log.exchanges).toEqual([
      {
        orderNumber: 2441,
        orderLineId: LINE,
        quantity: 2,
        variantId: VARIANT,
        wantedPickup: 'customer',
        addressId: ADDRESS,
      },
    ])
    await post('exchange-request', exchange({ addressId: null, wantedPickup: 'courier' }))
    expect(log.exchanges[1]).toMatchObject({ addressId: null, wantedPickup: 'courier' })
  })

  it('answers a refusal, and a size that sold out meanwhile with its title', async () => {
    state.exchange = { error: 'The time to exchange this order has passed.' }
    expect((await post('exchange-request', exchange())).json).toEqual({
      ok: false,
      error: 'The time to exchange this order has passed.',
    })
    state.exchange = { error: 'L / Black just sold out. Choose another size.', soldOut: 'L / Black' }
    expect((await post('exchange-request', exchange())).json).toEqual({
      ok: false,
      error: 'L / Black just sold out. Choose another size.',
      soldOut: 'L / Black',
    })
  })

  it('sends a signed-out shopper to sign in, and refuses another site', async () => {
    state.signedOut = true
    expect((await post('exchange-request', exchange())).json).toEqual({ ok: true, to: '/account/login' })
    state.signedOut = false
    expect((await post('exchange-request', exchange(), { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post('exchange-request', exchange(), {})).status).toBe(403)
    expect(log.exchanges).toEqual([])
  })

  it('refuses a body of the wrong shape, without calling the action', async () => {
    const bad = [
      'not json',
      exchange({ orderNumber: 2441.5 }),
      exchange({ orderLineId: 'l1; drop' }),
      exchange({ variantId: 7 }),
      exchange({ quantity: 0 }),
      exchange({ wantedPickup: 'drone' }),
      exchange({ addressId: 'x y' }),
      exchange({ addressId: 5 }),
    ]
    for (const body of bad) {
      expect((await post('exchange-request', body)).json).toEqual({
        ok: false,
        error: 'Something went wrong. Please try again.',
      })
    }
    expect(log.exchanges).toEqual([])
  })
})

const claim = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    orderNumber: 2441,
    orderLineId: LINE,
    problem: 'clicks',
    note: 'Left button double clicks.',
    photos: ['https://cdn.shop.in/c/1.jpg'],
    videoUrl: 'https://cdn.shop.in/c/v.mp4',
    links: ['https://drive.example.in/x'],
    serialNumber: 'SN-1',
    wantedPickup: 'courier',
    addressId: null,
    ...over,
  })

describe('POST /theme-actions/warranty-request', () => {
  it("hands submitWarrantyAction the claim and answers the request's page", async () => {
    const r = await post('warranty-request', claim())
    expect(r).toEqual({ status: 200, json: { ok: true, to: '/account/orders/2441/requests/15?sent=1' } })
    expect(log.claims).toEqual([
      {
        orderNumber: 2441,
        orderLineId: LINE,
        problem: 'clicks',
        note: 'Left button double clicks.',
        photos: ['https://cdn.shop.in/c/1.jpg'],
        videoUrl: 'https://cdn.shop.in/c/v.mp4',
        links: ['https://drive.example.in/x'],
        serialNumber: 'SN-1',
        wantedPickup: 'courier',
        addressId: null,
      },
    ])
  })

  it("answers the action's refusal, sends a signed-out shopper to sign in, refuses another site", async () => {
    state.claim = { error: 'A claim on this item was already declined.' }
    expect((await post('warranty-request', claim())).json).toEqual({
      ok: false,
      error: 'A claim on this item was already declined.',
    })
    state.signedOut = true
    expect((await post('warranty-request', claim())).json).toEqual({ ok: true, to: '/account/login' })
    state.signedOut = false
    expect((await post('warranty-request', claim(), { origin: 'https://evil.example' })).status).toBe(403)
  })

  it('refuses a body of the wrong shape, without calling the action', async () => {
    log.claims = []
    state.claim = null
    const bad = [
      'not json',
      claim({ problem: 'exploded' }),
      claim({ orderLineId: 'x y' }),
      claim({ photos: ['a', 'b', 'c', 'd'] }),
      claim({ links: [5] }),
      claim({ videoUrl: '' }),
      claim({ serialNumber: null }),
      claim({ wantedPickup: 'drone' }),
    ]
    for (const body of bad) {
      expect((await post('warranty-request', body)).json).toEqual({
        ok: false,
        error: 'Something went wrong. Please try again.',
      })
    }
    expect(log.claims).toEqual([])
  })
})

describe('POST /theme-actions/claim-video', () => {
  it("hands startClaimVideoAction the video's type and size and answers its ticket", async () => {
    const r = await post('claim-video', JSON.stringify({ type: 'video/mp4', size: 9_500_000, extra: 1 }))
    expect(r.json).toMatchObject({ ok: true, url: 'https://cdn.shop.in/c/v.mp4' })
    expect(log.videos).toEqual([{ type: 'video/mp4', size: 9_500_000 }])
    expect((await post('claim-video', JSON.stringify({ type: 'video/mp4', size: 0 }))).json).toEqual({
      ok: false,
      error: 'Something went wrong. Please try again.',
    })
    expect((await post('claim-video', JSON.stringify({ type: 'video/mp4', size: 5 }), {})).status).toBe(403)
    expect(log.videos).toHaveLength(1)
  })
})
