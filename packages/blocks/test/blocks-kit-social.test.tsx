import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import type { StoreReviews } from '../src/types'

const REVIEWS: StoreReviews = {
  summary: { rating: 4.7, count: 1234, stars: [0, 0, 10, 100, 1124] },
  reviews: [
    {
      id: 'r1',
      rating: 5,
      title: 'Great pad',
      body: 'Glides well.',
      name: 'Asha P.',
      verified: true,
      createdAt: '2026-11-01',
      product: { title: 'Glass pad', handle: 'glass-pad' },
      photos: [],
    },
  ],
}

type Components = Record<string, ComponentConfig | undefined>
const setup = (loadReviews = vi.fn(async (): Promise<StoreReviews | null> => REVIEWS)) => ({
  loadReviews,
  components: createBlocksConfig(async () => [], { loadReviews })
    .components as unknown as Components,
})
const draw = (c: Components, type: string, props: Record<string, unknown> = {}) => {
  const config = c[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: Record<string, unknown>) => ReactNode
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 'b1', ...props }))
}
const resolve = async (c: Components, type: string, props: Record<string, unknown> = {}) => {
  const fn = c[type]?.resolveData as (
    d: unknown,
    p: unknown,
  ) => Promise<{ props: Record<string, unknown> }>
  return (await fn({ props: { ...c[type]?.defaultProps, ...props } }, {})).props
}

describe('kit proof blocks', () => {
  it('reads the store rating once, however many Rating blocks ask', async () => {
    const { components, loadReviews } = setup()
    const a = await resolve(components, 'KitRating')
    await resolve(components, 'KitRating')
    expect(loadReviews).toHaveBeenCalledTimes(1)
    expect(a.rating).toBe(4.7)
    const html = draw(components, 'KitRating', a)
    expect(html).toContain('Rated 4.7 out of 5')
    expect(html).toContain('From 1,234 reviews')
  })

  it('keeps a typed rating and hides a store with no rating on the page', async () => {
    const { components } = setup(vi.fn(async () => null))
    expect((await resolve(components, 'KitRating', { source: 'fixed', rating: 4.2 })).rating).toBe(
      4.2,
    )
    const none = await resolve(components, 'KitRating')
    expect(draw(components, 'KitRating', none)).toBe('')
    expect(draw(components, 'KitRating', { ...none, puck: { isEditing: true } })).toContain('4.8')
  })

  it('draws published reviews as cards, and samples only in the editor', async () => {
    const { components } = setup()
    const props = await resolve(components, 'KitReviewCards')
    const html = draw(components, 'KitReviewCards', props)
    expect(html).toContain('Great pad')
    expect(html).toContain('Glass pad')
    expect(draw(components, 'KitReviewCards', { reviews: [] })).toBe('')
    expect(
      draw(components, 'KitReviewCards', { reviews: [], puck: { isEditing: true } }),
    ).toContain('Worth every rupee')
  })

  it('draws a stat', () => {
    const { components } = setup()
    const html = draw(components, 'KitStat', { value: '48 h', label: 'To ship' })
    expect(html).toContain('48 h')
    expect(html).toContain('To ship')
  })
})

describe('reviews at the theme’s full size', () => {
  it('writes the store’s count into the huge rating, over stars filled to the score', async () => {
    const { components } = setup()
    const rating = await resolve(components, 'KitRating')
    const html = draw(components, 'KitRating', {
      ...rating,
      size: 'huge',
      countText: 'From [count] shoppers',
    })
    expect(html).toContain('From 1,234 shoppers')
    expect(html).toContain('width:94%')
  })

  it('shows the latest reviewers and how many more there are, or nothing', async () => {
    const { components, loadReviews } = setup()
    const props = await resolve(components, 'KitReviewers')
    expect(loadReviews).toHaveBeenCalledWith({ limit: 6 })
    const html = draw(components, 'KitReviewers', props)
    expect(html).toContain('Asha P.')
    expect(html).toContain('5★ · Glass pad')
    expect(html).toContain('+1233')
    expect(draw(components, 'KitReviewers', { reviews: [], total: 0 })).toBe('')
  })

  it('shows review photos with who sent them, and nothing without a photo', async () => {
    const { components, loadReviews } = setup()
    const props = await resolve(components, 'KitReviewPhotos')
    expect(loadReviews).toHaveBeenCalledWith({ limit: 10, withPhotos: true })
    expect(draw(components, 'KitReviewPhotos', props)).toBe('')
    const withPhotos = [{ ...REVIEWS.reviews[0], photos: ['/a.jpg', '/b.jpg'] }]
    const html = draw(components, 'KitReviewPhotos', { reviews: withPhotos, limit: 10 })
    expect(html).toContain('1 / 2')
    expect(html).toContain('Photo from Asha P.&#x27;s review of Glass pad')
    expect(html).toContain('href="/products/glass-pad"')
  })

  it('draws the wall once per layout, with no second copy until it is near', async () => {
    const { components } = setup()
    const props = await resolve(components, 'KitReviewCards', { layout: 'wall' })
    const html = draw(components, 'KitReviewCards', props)
    // One review alone fills both rows; the first tilted column holds the third.
    expect(html.match(/<article/g)).toHaveLength(3)
    expect(draw(components, 'KitReviewCards', { layout: 'wall', reviews: [] })).toBe('')
  })

  it('asks which product before a review, and needs a label', () => {
    const { components } = setup()
    const html = draw(components, 'KitReviewWrite')
    expect(html).toContain('Write a review')
    expect(html).toContain('Which product are you reviewing?')
    expect(draw(components, 'KitReviewWrite', { label: '' })).toBe('')
  })

  it('leaves a section alone unless it is told to need reviews', () => {
    const { components } = setup()
    const none = 'not-has-[article]:hidden'
    expect(draw(components, 'KitSection')).not.toContain(none)
    expect(draw(components, 'KitSection', { needsReviews: true })).toContain(none)
    const editing = { needsReviews: true, puck: { isEditing: true } }
    expect(draw(components, 'KitSection', editing)).not.toContain(none)
  })
})
