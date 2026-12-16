import { describe, expect, it } from 'vitest'
import {
  blockDetail,
  plainText,
  rowDetail,
  slideRow,
  withAllProducts,
  wordsAsName,
} from './customize-row-detail'

const block = (type: string, props: Record<string, unknown>) =>
  ({ type, props: { id: type, ...props } }) as never

describe('Layers row detail', () => {
  it('names a Menu block by its store menu unless the merchant renamed it', () => {
    const menus = [{ handle: 'footer-shop', title: 'Footer · Shop' }]
    const row = (_name: string) => {
      const menu = block('BlocksMenu', { menu: 'footer-shop', heading: 'Shop', _name })
      return wordsAsName({ name: _name, detail: rowDetail(_name, menu, menus) }, menu)
    }
    expect(row('Shop')).toEqual({ name: 'Footer · Shop', detail: null })
    expect(row('Left links').name).toBe('Left links')
  })

  it('strips rich text to one line', () => {
    expect(plainText('<p>Pro-grade gear,&nbsp;designed <b>in India</b>.</p>\n<p>Built</p>')).toBe(
      'Pro-grade gear, designed in India . Built',
    )
  })

  it('names blocks by what they show', () => {
    expect(blockDetail(block('BlocksText', { body: '<p>Pro-grade gear</p>' }), null)).toBe(
      'Pro-grade gear',
    )
    expect(blockDetail(block('BlocksHeading', { text: 'Get drops first' }), null)).toBe(
      'Get drops first',
    )
    expect(blockDetail(block('BlocksButton', { label: 'Shop all' }), null)).toBe('Shop all')
    expect(
      blockDetail(
        block('BlocksLogo', { image: { url: 'https://cdn/x/logo%20dark.png?v=1' } }),
        null,
      ),
    ).toBe('logo dark.png')
    expect(blockDetail(block('Image', { image: { url: '/a.png', alt: 'Mouse' } }), null)).toBe(
      'Mouse',
    )
    const menus = [{ handle: 'footer-shop', title: 'Footer shop' }]
    expect(blockDetail(block('BlocksMenu', { menu: 'footer-shop', heading: 'Shop' }), menus)).toBe(
      'Footer shop',
    )
    expect(blockDetail(block('BlocksMenu', { menu: 'footer-shop', heading: 'Shop' }), null)).toBe(
      'Shop',
    )
    expect(blockDetail(block('BlocksGroup', { content: [] }), null)).toBe('')
  })

  it('names an orbit place by its product, else its collection', () => {
    const collections = [{ handle: 'glass-mousepads', title: 'Glass Mousepads' }]
    const name = (props: Record<string, unknown>) =>
      rowDetail('Orbit product', block('KitOrbitItem', props), null, collections)
    expect(name({ collection: 'glass-mousepads', resolved: { title: 'Pad' } })).toBe(
      'Glass Mousepads',
    )
    expect(name({ collection: 'all', productHandle: 'pulsar-x2' })).toBe('Pulsar x2')
    expect(name({ productHandle: 'x', resolved: { title: 'Pulsar X2' } })).toBe('Pulsar X2')
    expect(name({ collection: 'gone' })).toBeNull()
    expect(withAllProducts(null, 'All products')).toEqual([
      { handle: 'all', title: 'All products' },
    ])
    const own = [{ handle: 'all', title: 'Everything' }]
    expect(withAllProducts(own, 'All products')).toBe(own)
  })

  it('leaves the detail out when it repeats the name', () => {
    expect(rowDetail('Shop', block('BlocksMenu', { menu: 'x', heading: 'Shop' }), null)).toBeNull()
    expect(rowDetail('Heading', block('BlocksHeading', { text: 'Hi' }), null)).toBe('Hi')
  })

  describe('a slide', () => {
    const picture = { url: 'http://x/uploads/01a1fd68-3be1-75eb-a1b2-0123456789ab.webp', alt: '' }
    const slide = (content: unknown[], props = {}) =>
      block('BlocksSlide', { image: picture, content, ...props })
    const row = (s: never, index = 0) => slideRow('Slide', s, index, rowDetail('Slide', s, null))

    it('never shows the id of its picture', () => {
      expect(blockDetail(slide([]), null)).toBe('')
      expect(row(slide([]), 1)).toEqual({ name: 'Slide 2', detail: null })
    })

    it('is named by the heading or product inside it', () => {
      const bar = (props: Record<string, unknown>) =>
        slide([
          block('KitSlideNumber', {}),
          block('BlocksProductCard', { productHandle: 'lofree-hyzen', content: [], ...props }),
        ])
      expect(row(bar({ resolved: { title: 'Lofree Hyzen' } })).detail).toBe('Lofree Hyzen')
      expect(row(bar({})).detail).toBe('Lofree hyzen')
      const headed = slide([block('BlocksGroup', { content: [block('T', { text: 'New in' })] })])
      expect(row(headed)).toEqual({ name: 'Slide', detail: 'New in' })
    })

    it("keeps its own words and the merchant's name", () => {
      const alt = { image: { ...picture, alt: 'Desk setup' } }
      expect(row(slide([], alt))).toEqual({ name: 'Slide', detail: 'Desk setup' })
      const named = slide([], { _name: 'Sale' })
      expect(slideRow('Sale', named, 2, null)).toEqual({ name: 'Sale', detail: null })
    })
  })
})
