import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { holdsProducts } from '../src/components/blocks-kit/later'
import { compactProduct, withImageVariants } from '../src/image-variants'
import { createBlocksConfig } from '../src/puck-config'
import { renderBlock } from '../src/slots'

const components = createBlocksConfig(async () => [], {}).components as unknown as Record<
  string,
  ComponentConfig | undefined
>
const loadLater = async () => ({})
const draw = (type: string, props: Record<string, unknown>, metadata: Record<string, unknown>) =>
  renderToStaticMarkup(
    renderBlock({ type, props: { id: `${type}-1`, ...props } }, components, { metadata }),
  )
const text = (id: string) => ({ type: 'BlocksText', props: { id, body: `<p>words ${id}</p>` } })
const grid = (id: string) => ({
  type: 'BlocksProductGrid',
  props: { id, content: [], products: [] },
})
const tab = (n: number, ...content: unknown[]) => ({
  type: 'KitTab',
  props: { id: `tab-${n}`, label: `Tab ${n}`, content },
})
const TABS = {
  labels: ['One', 'Two', 'Three'],
  content: [tab(1, grid('g1'), text('t1')), tab(2, grid('g2'), text('t2')), tab(3, text('t3'))],
}

describe('later tabs and slides', () => {
  it('keeps a place for other tabs that hold products; words stay in the page', () => {
    const html = draw('KitTabs', TABS, { loadLater })
    expect(html).toContain('words t1')
    expect(html).not.toContain('words t2')
    expect(html).toContain('words t3')
    expect(html.match(/data-kit-later="waiting"/g)).toHaveLength(1)
  })

  it('draws every tab at once without a loader, as in the editor', () => {
    const html = draw('KitTabs', TABS, { designMode: true })
    for (const t of ['words t1', 'words t2', 'words t3']) expect(html).toContain(t)
    expect(html).not.toContain('data-kit-later')
  })

  it('draws the slides in view, on the wider of the two screens', () => {
    const slides = [1, 2, 3].map((n) => ({
      type: 'BlocksGroup',
      props: { id: `s${n}`, content: [grid(`g${n}`), text(`s${n}`)] },
    }))
    const html = draw(
      'KitCarousel',
      { perView: 1, perViewPhone: 2, content: slides },
      { loadLater },
    )
    expect(html).toContain('words s2')
    expect(html).not.toContain('words s3')
    const film = draw('KitCarousel', { controls: 'film', content: slides }, { loadLater })
    expect(film).toContain('words s3')
  })

  it('keeps no place for a Product whose product is gone', () => {
    expect(holdsProducts({ type: 'KitProduct', props: { resolved: {} } })).toBe(true)
    expect(holdsProducts({ type: 'KitProduct', props: { resolved: null } })).toBe(false)
  })
})

describe('compactProduct', () => {
  it('is rebuilt whole, and is one object for one product', () => {
    const url = (w: number, f: string) => `https://cdn.test/a-w${w}.${f}`
    const variants = { '320': { avif: url(320, 'avif'), webp: url(320, 'webp') } }
    const product = { id: 'p', images: [{ url: 'https://cdn.test/a.jpg', alt: null, variants }] }
    const small = compactProduct(product)
    expect(small.images[0]).not.toHaveProperty('variants')
    expect(compactProduct(product)).toBe(small)
    expect(withImageVariants(small)).toEqual(product)
  })
})
