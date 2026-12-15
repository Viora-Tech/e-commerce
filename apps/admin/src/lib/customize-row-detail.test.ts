import { describe, expect, it } from 'vitest'
import { blockDetail, plainText, rowDetail } from './customize-row-detail'

const block = (type: string, props: Record<string, unknown>) =>
  ({ type, props: { id: type, ...props } }) as never

describe('Layers row detail', () => {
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

  it('leaves the detail out when it repeats the name', () => {
    expect(rowDetail('Shop', block('BlocksMenu', { menu: 'x', heading: 'Shop' }), null)).toBeNull()
    expect(rowDetail('Heading', block('BlocksHeading', { text: 'Hi' }), null)).toBe('Hi')
  })
})
