import { describe, expect, it } from 'vitest'
import {
  appBlockSlots,
  fillReviewsSlot,
  type PlainReviewsWidget,
  reviewsWidgetHtml,
} from './reviews-widget'

const SLOT =
  '<div class="commerce-app-block commerce-app-block--reviews" data-commerce-app-block="reviews"><h2 class="commerce-app-block__heading h4">Customer reviews</h2></div>'

const review = (n: number): PlainReviewsWidget['reviews'][number] => ({
  id: `r${n}`,
  rating: 5,
  title: '',
  body: 'Good <b>',
  name: 'Asha',
  verified: false,
  helpful: 0,
  reply: null,
  whenLabel: 'Today',
  photos: [],
})

const widget = (o: Partial<PlainReviewsWidget> = {}): PlainReviewsWidget => ({
  productId: 'p1',
  productTitle: 'Pad',
  productImage: null,
  storeName: 'Shop',
  summary: { rating: 5, count: 1, stars: [0, 0, 0, 0, 1] },
  reviews: [review(1)],
  write: 'open',
  signInUrl: '/account/login',
  verifiedOrder: null,
  knownName: '',
  emailKnown: false,
  onlyVerified: false,
  showPhotos: true,
  ...o,
})

describe('reviews widget on plain pages', () => {
  it('writes the widget after the slot heading, once', () => {
    const html = fillReviewsSlot(`${SLOT}${SLOT}`, 'W')
    expect(html).toBe(`${SLOT.replace('</h2>', '</h2>W')}${SLOT}`)
    expect(fillReviewsSlot('<p>none</p>', 'W')).toBeNull()
  })

  it('names every app block slot', () => {
    expect(appBlockSlots(`${SLOT}<div data-commerce-app-block="reviews-carousel"></div>`)).toEqual([
      'reviews',
      'reviews-carousel',
    ])
  })

  it('escapes review text and keeps cards past six for Show more', () => {
    const html = reviewsWidgetHtml(widget({ reviews: Array.from({ length: 7 }, (_, i) => review(i)) }))
    expect(html).toContain('Good &lt;b&gt;')
    expect(html.match(/<article[^>]* hidden>/g)).toHaveLength(1)
    expect(html).toContain('data-rv-more')
  })

  it('shows Sign in to review, and no form, to a signed-out shopper where only buyers review', () => {
    const html = reviewsWidgetHtml(widget({ write: 'signin', onlyVerified: true }))
    expect(html).toContain('Sign in to review')
    expect(html).not.toContain('<dialog')
  })
})
