import { describe, expect, it } from 'vitest'
import { checkItem, invalidItems, tidyItem } from './menu-item-check'

describe('menu item check', () => {
  it('needs a label and a link, like Shopify', () => {
    expect(checkItem({ id: 'a', title: '', type: 'url', value: '' })).toEqual({
      label: 'missing',
      link: 'missing',
    })
    expect(checkItem({ id: 'a', title: 'Home', type: 'home' })).toBeNull()
    expect(checkItem({ id: 'a', title: 'Shop', type: 'collection', value: 'mice' })).toBeNull()
  })

  it('refuses typed text that is not an address', () => {
    expect(checkItem({ id: 'a', title: 'X', type: 'url', value: 'mouse' })).toEqual({ link: 'bad' })
    expect(checkItem({ id: 'a', title: 'X', type: 'url', value: '/pages/about' })).toBeNull()
  })

  it('finds nested problems and tidies addresses', () => {
    const items = [
      {
        id: 'p',
        title: 'Shop',
        type: 'home' as const,
        children: [{ id: 'c', title: '', type: 'home' as const }],
      },
    ]
    expect([...invalidItems(items).keys()]).toEqual(['c'])
    expect(tidyItem({ id: 'u', title: ' Site ', type: 'url', value: 'waimers.in' })).toEqual({
      id: 'u',
      title: 'Site',
      type: 'url',
      value: 'https://waimers.in/',
    })
  })
})
