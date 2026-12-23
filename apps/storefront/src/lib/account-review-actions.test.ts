import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  currentCustomer: vi.fn(),
  limited: vi.fn(),
  getOrder: vi.fn(),
  lineProducts: vi.fn(),
  purchaseOf: vi.fn(),
  buyerReviews: vi.fn(),
  submitReview: vi.fn(),
  reviewsState: vi.fn(),
}))

class ReviewRejected extends Error {
  constructor(
    readonly reason: string,
    readonly field?: string,
  ) {
    super(reason)
  }
}

vi.mock('server-only', () => ({}))
vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret' }))
vi.mock('@commerce/core', () => ({ getCustomerOrder: m.getOrder }))
vi.mock('@commerce/plugin-reviews/server', () => ({
  buyerReviews: m.buyerReviews,
  openPhotoToken: (_: string, t: unknown) => (t === 'good' ? 'media-1' : null),
  // The app's form rules, cut down to what these tests need.
  parseReviewForm: (form: FormData) => {
    const rating = Number(form.get('rating'))
    if (!(rating >= 1 && rating <= 5)) return { ok: false, field: 'rating' }
    const body = String(form.get('body') ?? '')
    if (body.length < 2) return { ok: false, field: 'body' }
    return {
      ok: true,
      value: {
        productId: String(form.get('product_id')),
        rating,
        title: String(form.get('title') ?? ''),
        body,
        name: String(form.get('name') ?? ''),
        email: '',
      },
    }
  },
  purchaseOf: m.purchaseOf,
  ReviewRejected,
  reviewsState: m.reviewsState,
  submitReview: m.submitReview,
}))
vi.mock('./account-reviews', () => ({
  orderLineProducts: m.lineProducts,
  reviewableOrder: (o: { status: string; shipment: string }) =>
    o.status !== 'cancelled' && o.shipment === 'delivered',
}))
vi.mock('./customer-session', () => ({ currentCustomer: m.currentCustomer }))
vi.mock('./rate-limit', () => ({ rateLimited: m.limited }))
vi.mock('./request-store', () => ({ requestStoreId: async () => 's1' }))
vi.mock('./store-context', () => ({
  inStore: async (_: string, fn: (t: unknown) => unknown) => fn({}),
}))

const { leaveReviewAction } = await import('./account-review-actions')

const ME = { id: 'c1', email: 'rohan@example.in', name: 'Rohan Iyer' }
const PRODUCT = '11111111-1111-1111-1111-111111111111'
const ORDER = {
  id: 'o1',
  number: 1029,
  status: 'completed',
  shipment: 'delivered',
  email: 'rohan@example.in',
  lines: [{ id: 'l1', variantId: 'v1' }],
}
const form = (over: Record<string, string> = {}) => {
  const f = new FormData()
  const values = {
    order_number: '1029',
    product_id: PRODUCT,
    rating: '4',
    body: 'Very smooth glide.',
    name: 'Rohan Iyer',
    ...over,
  }
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

beforeEach(() => {
  vi.clearAllMocks()
  m.currentCustomer.mockResolvedValue(ME)
  m.limited.mockResolvedValue({ ok: true })
  m.reviewsState.mockResolvedValue({ installed: true, settings: { publishing: 'none' } })
  m.getOrder.mockResolvedValue(ORDER)
  m.lineProducts.mockResolvedValue(new Map([['v1', PRODUCT]]))
  m.purchaseOf.mockResolvedValue({ orderId: 'o1', orderNumber: 1029 })
  m.buyerReviews.mockResolvedValue(new Map())
  m.submitReview.mockResolvedValue({ id: 'r1', status: 'pending', verified: true })
})

describe('leaving a review from the order page', () => {
  it('needs a signed-in shopper', async () => {
    m.currentCustomer.mockResolvedValue(null)
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'signin' })
    expect(m.submitReview).not.toHaveBeenCalled()
  })

  it('answers a missing rating or text under its field', async () => {
    expect(await leaveReviewAction(form({ rating: '0' }))).toEqual({
      ok: false,
      error: 'rating',
      field: 'rating',
    })
    expect(await leaveReviewAction(form({ body: '' }))).toEqual({
      ok: false,
      error: 'body',
      field: 'body',
    })
  })

  it('refuses an item the shopper did not buy on this order', async () => {
    m.lineProducts.mockResolvedValue(new Map([['v1', 'another-product']]))
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'not_bought' })
    expect(m.submitReview).not.toHaveBeenCalled()
  })

  it('refuses when the app finds no purchase', async () => {
    m.purchaseOf.mockResolvedValue(null)
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'not_bought' })
    expect(m.purchaseOf).toHaveBeenCalledWith(expect.anything(), {
      productId: PRODUCT,
      customerId: 'c1',
      email: 'rohan@example.in',
    })
    expect(m.submitReview).not.toHaveBeenCalled()
  })

  it('refuses an order that is not delivered yet, or someone else’s', async () => {
    m.getOrder.mockResolvedValueOnce({ ...ORDER, shipment: 'in_transit' })
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'not_bought' })
    m.getOrder.mockResolvedValueOnce(null)
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'not_bought' })
    expect(m.submitReview).not.toHaveBeenCalled()
  })

  it('refuses a second review of the same item', async () => {
    m.buyerReviews.mockResolvedValue(new Map([[PRODUCT, { rating: 5, status: 'published' }]]))
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'already' })
    expect(m.submitReview).not.toHaveBeenCalled()
  })

  it('words the app’s own "already" the same way', async () => {
    m.submitReview.mockRejectedValue(new ReviewRejected('already'))
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'already' })
  })

  it('says the review waits when the shop holds reviews', async () => {
    expect(await leaveReviewAction(form())).toEqual({ ok: true, status: 'pending' })
  })

  it('says the review is live when the shop publishes it', async () => {
    m.submitReview.mockResolvedValue({ id: 'r1', status: 'published', verified: true })
    expect(await leaveReviewAction(form())).toEqual({ ok: true, status: 'published' })
  })

  it('sends it as the signed-in customer with only their signed photos', async () => {
    const f = form()
    f.append('photos', 'good')
    f.append('photos', 'forged')
    await leaveReviewAction(f)
    expect(m.submitReview).toHaveBeenCalledWith(
      expect.anything(),
      's1',
      expect.objectContaining({
        productId: PRODUCT,
        rating: 4,
        email: 'rohan@example.in',
        photoMediaIds: ['media-1'],
        customer: { id: 'c1', email: 'rohan@example.in' },
      }),
      { publishing: 'none' },
    )
  })

  it('falls back to the order email for a phone-only account', async () => {
    m.currentCustomer.mockResolvedValue({ ...ME, email: null })
    await leaveReviewAction(form())
    expect(m.submitReview).toHaveBeenCalledWith(
      expect.anything(),
      's1',
      expect.objectContaining({ customer: { id: 'c1', email: 'rohan@example.in' } }),
      expect.anything(),
    )
  })

  it('says reviews are off when the app is not installed', async () => {
    m.reviewsState.mockResolvedValue({ installed: false, settings: {} })
    expect(await leaveReviewAction(form())).toEqual({ ok: false, error: 'off' })
  })
})
