import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { flowExtras } from '../src/components/blocks-theme/blocks-flow-styles'
import BlocksText from '../src/components/blocks-theme/blocks-text'
import { groupLayout, sectionLayout } from '../src/components/blocks-theme/blocks-theme-styles'
import { createBlocksConfig, type ProductLoader } from '../src/puck-config'
import { stockCounter } from '../src/sections/blocks-kit-store'
import type { CardProduct } from '../src/types'

type Components = Record<string, ComponentConfig | undefined>

const product = (handle: string, available: number) =>
  ({ id: handle, handle, available }) as unknown as CardProduct

const draw = (components: Components, props: Record<string, unknown> = {}) => {
  const config = components.KitStockCount
  if (!config?.render) throw new Error('no KitStockCount')
  const Render = config.render as (p: Record<string, unknown>) => React.ReactNode
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 's1', ...props }))
}

describe('group separator and phone scroll', () => {
  it('adds nothing when neither is chosen, so older groups draw the same', () => {
    expect(flowExtras({}, 'row', '1rem')).toEqual({ className: '', style: {} })
    const before = groupLayout({ direction: 'row', gap: 24 })
    expect(before.inner.style).toEqual({ gap: '1.5rem' })
    expect(before.inner.className).not.toContain('before:')
    expect(sectionLayout({ direction: 'row', gap: 24 }).inner.style).toEqual({ gap: '1.5rem' })
  })

  it('draws dots in the gaps of a row, only from tablet up when the row stacks', () => {
    const row = flowExtras({ separator: 'dot' }, 'row', '2rem')
    expect(row.className).toContain("[&>*+*]:before:content-['']")
    expect(row.style).toEqual({ '--bk-gap': '2rem' })
    expect(flowExtras({ separator: 'line' }, 'stacked', '1rem').className).toMatch(/^md:/)
    expect(flowExtras({ separator: 'dot' }, 'column', '1rem').className).toBe('')
  })

  it('keeps a scrolling row on one line on a phone instead of stacking it', () => {
    const scroll = groupLayout({ direction: 'row', scrollOnPhone: true })
    expect(scroll.inner.className).toContain('flex-row')
    expect(scroll.inner.className).not.toContain('flex-col')
    expect(scroll.inner.className).toContain('max-md:overflow-x-auto')
    const section = sectionLayout({ direction: 'row', scrollOnPhone: true, separator: 'dot' })
    expect(section.inner.className).toContain('max-md:flex-nowrap!')
    expect(section.inner.className).toContain('[&>*+*]:before:size-1')
  })
})

describe('Stock count', () => {
  it('counts in-stock products through the store count, else the product loader', async () => {
    const load: ProductLoader = async () => [product('a', 2), product('b', 0), product('c', 5)]
    expect(await stockCounter(load)('all')).toBe(2)
    expect(
      await stockCounter(load, async (_h, counts) => (counts === 'stock' ? 85 : 0))('all'),
    ).toBe(85)
    expect(await stockCounter(load)('')).toBe(0)
    expect(await stockCounter(async () => Promise.reject(new Error('down')))('all')).toBe(0)
  })

  it('loads the count in resolveData and draws the line linking to the in-stock filter', async () => {
    const components = createBlocksConfig(async () => [], {
      loadProductCount: async (handle, counts) =>
        handle === 'mice' && counts === 'stock' ? 12 : 0,
    }).components as unknown as Components
    const resolve = components.KitStockCount?.resolveData as unknown as (d: {
      props: Record<string, unknown>
    }) => Promise<{ props: Record<string, unknown> }>
    const { props } = await resolve({
      props: { ...components.KitStockCount?.defaultProps, collection: 'mice' },
    })
    expect(props.total).toBe(12)
    const html = draw(components, props)
    expect(html).toContain('12 products in stock')
    expect(html).toContain('href="/collections/mice?filter.v.availability=1"')
  })

  it('counts every product of a collection through the collection loader', async () => {
    const components = createBlocksConfig(async () => [], {
      loadCollections: async (handles) =>
        handles.map((handle) => ({ handle, title: handle, imageUrl: null, productCount: 34 })),
    }).components as unknown as Components
    const resolve = components.KitStockCount?.resolveData as unknown as (d: {
      props: Record<string, unknown>
    }) => Promise<{ props: Record<string, unknown> }>
    const { props } = await resolve({
      props: {
        ...components.KitStockCount?.defaultProps,
        collection: 'mice',
        counts: 'all',
        text: '{count} products',
        strong: false,
      },
    })
    expect(props.total).toBe(34)
    const html = draw(components, props)
    expect(html).toContain('34 products')
    expect(html).toContain('href="/collections/mice"')
    expect(html).not.toContain('font-semibold')
  })

  it('hides on the live page with nothing in stock and shows a sample in the editor', () => {
    const components = createBlocksConfig(async () => []).components as unknown as Components
    expect(draw(components, { total: 0 })).toBe('')
    expect(draw(components, { total: 0, puck: { isEditing: true } })).toContain(
      '85 products in stock',
    )
  })
})

describe('a card of equal cells', () => {
  it('shares the row out and draws no mark in the gaps', () => {
    const cells = flowExtras({ separator: 'cells' }, 'stacked', '0rem')
    expect(cells.className).toContain('md:[&>*]:flex-[1_1_14rem]')
    expect(cells.className).not.toContain('before:')
    expect(cells.style).toEqual({})
  })

  it('puts the count icon on a tile only when asked', () => {
    const components = createBlocksConfig(async () => []).components as unknown as Components
    expect(draw(components, { total: 4 })).not.toContain('data-slot="icon-tile"')
    expect(draw(components, { total: 4, tile: true })).toContain('data-slot="icon-tile"')
  })
})

describe('Text colour', () => {
  it('stays soft by default and can be the full text colour', () => {
    expect(renderToStaticMarkup(<BlocksText body="<p>Hi</p>" />)).toContain(
      'text-(--muted-foreground)',
    )
    const full = renderToStaticMarkup(<BlocksText body="<p>Hi</p>" tone="full" />)
    expect(full).toContain('text-(--foreground)')
    expect(full).not.toContain('muted-foreground')
  })
})
