/** SOURCE OF TRUTH: tests for an add to cart the cart refuses — WHAT: `addLineAction` gives the reason in words for each refusal (also when the cart already holds the most it may), and an imported theme's /cart/add gets Shopify's 422 with that reason / WHY: a thrown server action loses its words in production, so the shopper saw nothing */
import {
  CartLimitExceeded,
  NotLaunchedYet,
  NotSoldInMarket,
  OutOfStock,
  PreorderLimitReached,
  PreorderMixedCart,
  PriceNotSet,
  VariantHidden,
} from '@commerce/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ add: vi.fn(), locale: 'en', revalidate: vi.fn() }))

vi.mock('@commerce/core', async (original) => ({
  ...(await original<typeof import('@commerce/core')>()),
  addToCart: m.add,
  resolveThemeVariantId: async () => 'v1',
}))
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ 'x-market-locale': m.locale }),
}))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('./own-cart', () => ({
  addToOwnCart: async (
    _store: string,
    _ids: string[],
    add: (ctx: unknown, id: string, market: string | null) => Promise<void>,
  ) => {
    await add({}, 'c1', null)
    return 'c1'
  },
}))
vi.mock('./inbox', () => ({ hasChatCookie: async () => false, postChatCartLine: vi.fn() }))
vi.mock('./request-store', () => ({ requestStoreId: async () => 's1' }))
vi.mock('./store-context', () => ({
  inStore: (_: string, work: (tx: unknown) => unknown) => work({}),
}))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./request-log', () => ({ withEvlog: (handler: unknown) => handler }))
vi.mock('./hono-island/actions', () => ({ islandAction: vi.fn() }))
vi.mock('./liquid-editor-sections', () => ({ editorSectionsResponse: vi.fn() }))
vi.mock('./liquid-static-section', () => ({ renderStaticLiquidSection: vi.fn() }))
vi.mock('./contact-actions', () => ({ submitContact: vi.fn() }))
vi.mock('./newsletter-actions', () => ({ subscribeAction: vi.fn() }))
vi.mock('./privacy-actions', () => ({ recordConsentAction: vi.fn() }))
vi.mock('./recommendations-route', () => ({ recommendationsResponse: vi.fn() }))

const { addLineAction } = await import('./cart-actions')
const { POST } = await import('../app/-s/[storeId]/theme-actions/[action]/route')

beforeEach(() => {
  vi.clearAllMocks()
  m.add.mockResolvedValue(1)
  m.locale = 'en'
})

describe('addLineAction', () => {
  it.each([
    [new OutOfStock('v1'), /sold out/],
    [new PreorderLimitReached('v1'), /Pre-orders for this item are full/],
    [new CartLimitExceeded('p1', 'Claw mouse', 2), /up to 2 of Claw mouse/],
    [new NotLaunchedYet('v1', new Date()), /not on sale yet/],
    [new PriceNotSet('v1'), /not on sale yet/],
    [new VariantHidden('v1'), /no longer sold/],
    [new NotSoldInMarket('v1'), /not sold in your country/],
    [new PreorderMixedCart('Pre-orders alone, please.', null), /^Pre-orders alone, please\.$/],
  ])('says why: %s', async (err, words) => {
    m.add.mockRejectedValue(err)
    expect((await addLineAction('v1', 1))?.error).toMatch(words)
  })

  it('says so when the cart already holds the most it may, so nothing was added', async () => {
    m.add.mockResolvedValue(0)
    expect((await addLineAction('v1', 1))?.error).toMatch(/already has the most/)
  })

  it('answers in Hindi on a Hindi page', async () => {
    m.locale = 'hi'
    m.add.mockRejectedValue(new OutOfStock('v1'))
    expect((await addLineAction('v1', 1))?.error).toMatch(/[\u0900-\u097f]/)
  })

  it('still throws what is not the shopper’s to fix, and is quiet when it added', async () => {
    expect(await addLineAction('v1', 1)).toBeUndefined()
    m.add.mockRejectedValue(new Error('database down'))
    await expect(addLineAction('v1', 1)).rejects.toThrow('database down')
  })
})

describe('an imported theme’s /cart/add', () => {
  const post = (accept: string, fields: Record<string, string> = { id: '123' }) => {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.set(name, value)
    return POST(
      new Request('https://shop.example/theme-actions/cart-add', {
        method: 'POST',
        headers: { accept, host: 'shop.example', referer: 'https://shop.example/products/claw' },
        body: form,
      }),
      { params: Promise.resolve({ storeId: 's1', action: 'cart-add' }) },
    )
  }

  it('adds a product with its ticked accessories, sent together', async () => {
    const res = await post('application/json', {
      'items[0][id]': '123',
      'items[0][quantity]': '2',
      'items[1][id]': '456',
      'items[1][quantity]': '1',
    })
    expect(res.status).toBe(200)
    expect(m.add.mock.calls.map((c) => c[3])).toEqual([2, 1])
  })

  it('answers its script as Shopify does: 422 with the reason', async () => {
    m.add.mockRejectedValue(new OutOfStock('v1'))
    const res = await post('application/json')
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body).toMatchObject({ status: 422, description: expect.stringMatching(/sold out/) })
    expect(body.message).toBe(body.description)
  })

  it('never shows the words of an error of ours', async () => {
    m.add.mockRejectedValue(new Error('database down'))
    const body = await (await post('application/json')).json()
    expect(body.description).toMatch(/could not be added/)
  })

  it('sends a plain form back to its page with the reason for the page to show', async () => {
    m.add.mockRejectedValue(new OutOfStock('v1'))
    const res = await post('text/html')
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/products/claw')
    expect(decodeURIComponent(res.headers.get('set-cookie') ?? '')).toMatch(
      /^wc_cart_refused=123\|.*sold out.*; Path=\/; Max-Age=60; SameSite=Lax$/,
    )
  })
})
