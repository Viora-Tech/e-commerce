import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { splitClass } from '../src/components/blocks-theme/blocks-split-styles'
import { createBlocksConfig } from '../src/puck-config'
import type { CardProduct } from '../src/types'

type Components = Record<string, ComponentConfig | undefined>
const card = (handle: string) =>
  ({ id: `id-${handle}`, handle, title: handle, images: [] }) as unknown as CardProduct
const loadProducts = vi.fn(async () => [card('a'), card('b')])
const components = createBlocksConfig(loadProducts, {
  loadProduct: async (handle) => (handle === 'gone' ? null : card(handle)),
}).components as unknown as Components
const slot = (html: string) => (p?: { className?: string }) => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup
  <div className={p?.className} dangerouslySetInnerHTML={{ __html: html }} />
)
const draw = (type: string, props: Record<string, unknown>) => {
  const c = components[type]
  const Render = c?.render as (p: Record<string, unknown>) => React.ReactElement
  return renderToStaticMarkup(
    <Render {...c?.defaultProps} id="x" {...props} puck={{ metadata: {} }} />,
  )
}

describe('settings added for the editor panels (frames 92 to 101)', () => {
  it('have no default, so saved blocks draw as before', () => {
    const added: Record<string, string[]> = {
      BlocksHeading: ['level'],
      BlocksButton: ['full'],
      BlocksEmailSignup: ['buttonLook', 'success'],
      KitTabs: ['openFirst'],
      BlocksImageWithText: ['split', 'pictureHeight', 'pictureFirst'],
      BlocksRelatedProducts: ['hideEmpty'],
      BlocksProductGrid: ['products'],
    }
    for (const [type, names] of Object.entries(added))
      for (const name of names) {
        expect(components[type]?.fields, type).toHaveProperty(name)
        expect(components[type]?.defaultProps, type).not.toHaveProperty(name)
      }
    expect(splitClass({})).toBe('')
  })

  it('keeps a heading its size whatever its level', () => {
    expect(draw('BlocksHeading', { text: 'Hi', size: 'h2' })).toContain('<h2')
    const h1 = draw('BlocksHeading', { text: 'Hi', size: 'h2', level: 'h1' })
    expect(h1).toContain('<h1')
    // base.css sizes a heading by its tag; the `h2` class keeps the size that was picked.
    expect(h1).toMatch(/class="[^"]*\bh2\b/)
    expect(draw('BlocksHeading', { text: 'Hi', size: 'h2' })).not.toMatch(/class="[^"]*\sh2\b/)
  })

  it('opens no tab until one is picked when the first one is not open', () => {
    const tabs = { labels: ['One', 'Two'], content: slot('') }
    expect(draw('KitTabs', tabs)).toContain('aria-selected="true"')
    expect(draw('KitTabs', { ...tabs, openFirst: false })).not.toContain('aria-selected="true"')
  })

  it('puts an arrow on the signup button, its words still read out', () => {
    const html = draw('BlocksEmailSignup', { button: 'Join', buttonLook: 'arrow' })
    expect(html).toContain('<span class="sr-only">Join</span>')
    expect(html).toContain('<svg')
  })

  it('lists picked products in order, and asks for related ones by product', async () => {
    const resolve = components.BlocksProductGrid?.resolveData as (
      d: unknown,
      p: unknown,
    ) => Promise<{ props: { resolved: CardProduct[] } }>
    const ask = async (props: Record<string, unknown>) =>
      (
        await resolve(
          { props: { limit: 4, content: [], ...props } },
          { metadata: { product: { id: 'id-a', handle: 'a' } } },
        )
      ).props.resolved.map((p) => p.handle)
    expect(await ask({ source: 'picked', products: 'c, gone,b' })).toEqual(['c', 'b'])
    expect(await ask({ source: 'recommended' })).toEqual(['b'])
    expect(loadProducts).toHaveBeenLastCalledWith({ limit: 5, relatedTo: 'id-a' })
  })

  it('draws Columns by count and ratio', () => {
    const html = (props: Record<string, unknown>) =>
      draw('KitColumns', { content: slot(''), ...props })
    expect(html({})).toContain('md:grid-cols-2')
    expect(html({ ratio: '2:1' })).toContain('md:grid-cols-[2fr_1fr]')
    expect(html({ columns: 4, ratio: '2:1' })).toContain('lg:grid-cols-4')
    expect(components.KitColumns?.defaultProps?.content).toHaveLength(2)
  })
})
