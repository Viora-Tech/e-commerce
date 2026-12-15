import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitHeadline from '../src/components/blocks-kit/kit-headline'
import KitOrbitItem from '../src/components/blocks-kit/kit-orbit-item'
import { createBlocksConfig } from '../src/puck-config'
import { orbitProduct } from '../src/sections/blocks-kit-orbit'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'
import type { CardProduct } from '../src/types'

const DAY = 86_400_000
const product = (handle: string, available = 1, images = [{ url: `/${handle}.jpg`, alt: '' }]) =>
  ({ handle, title: handle, available, images }) as unknown as CardProduct
const products = [product('sold', 0), product('bare', 1, []), product('a'), product('b')]

describe('Orbit', () => {
  it('takes its products and any block for the middle', () => {
    const components = createBlocksConfig(async () => []).components as unknown as Record<
      string,
      ComponentConfig | undefined
    >
    const allow = (
      components.KitOrbit?.fields as Record<string, { allow?: string[] } | undefined> | undefined
    )?.content?.allow
    expect(allow).toEqual(['KitOrbitItem', ...BLOCKS_IN_GROUPS])
    expect(BLOCKS_IN_GROUPS).not.toContain('KitOrbitItem')
  })

  it('shows only products in stock with a picture, another each day', () => {
    expect(orbitProduct(products, 'first', 'x', 0)?.handle).toBe('a')
    const days = [0, 1].map((d) => orbitProduct(products, 'daily', 'x', d * DAY)?.handle)
    expect([...days].sort()).toEqual(['a', 'b'])
    expect(orbitProduct(products, 'daily', 'x', DAY / 2)?.handle).toBe(days[0])
    expect(orbitProduct(products.slice(0, 2), 'daily', 'x', 0)).toBeNull()
  })

  it('leaves no empty circle on the live page', () => {
    expect(renderToStaticMarkup(<KitOrbitItem />)).toBe('')
    expect(renderToStaticMarkup(<KitOrbitItem editing />)).toContain('data-orbit')
    expect(renderToStaticMarkup(<KitOrbitItem resolved={product('a')} />)).toContain(
      'href="/products/a"',
    )
  })
})

describe('Headline', () => {
  const draw = (text: string, words = '') =>
    renderToStaticMarkup(<KitHeadline text={text} words={words} size="big" />)

  it('marks the word in brackets and reads it once', () => {
    const html = draw('Find your [match] now', 'mouse|pad')
    expect(html).toContain('Find your <span')
    expect(html).toContain('<span class="sr-only">match</span>')
    expect(html).toContain('</span> now</h2>')
    expect(html).not.toContain('mouse')
  })

  it('is a plain heading without brackets, and nothing when blank', () => {
    expect(draw('Find it')).toMatch(/>Find it<\/h2>$/)
    expect(draw(' ')).toBe('')
  })
})
