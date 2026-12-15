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
