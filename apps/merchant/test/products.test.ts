import { describe, expect, it } from 'vitest'
import { productsHi } from '../src/data/hi/products'
import { productsCopy } from '../src/data/products'
import { isUnsure } from '../src/lib/api-error'
import { withoutSettled } from '../src/lib/product-draft'
import {
  type EditableProduct,
  EMPTY_DRAFT,
  homeLocation,
  priceRows,
  productChanges,
  productPatch,
  samePrice,
  stockReasons,
} from '../src/lib/product-edit'
import { itemName, percentOff, priceRange, stockWords } from '../src/lib/product-words'
import { groupedRupees, rupeesText, typedPaise } from '../src/lib/rupees'

const base = {
  title: 'Black',
  pricePaise: 449_900,
  mrpPaise: 549_900,
  onHand: 3,
  trackInventory: true,
  components: [],
}
const product: EditableProduct = {
  status: 'active',
  title: 'Glass pad',
  variants: [
    { ...base, id: 'a' },
    { ...base, id: 'b', title: 'Grey', onHand: 0 },
  ],
}

describe('typed rupees', () => {
  it('reads an amount, keeps empty apart from wrong, and shows paise only when there are some', () => {
    expect(typedPaise('4,499')).toBe(449_900)
    expect(typedPaise('')).toBeNull()
    expect(typedPaise('4..9')).toBeUndefined()
    expect(rupeesText(49_950)).toBe('499.50')
    expect(groupedRupees('4499')).toBe('4,499')
    expect(groupedRupees('4..9')).toBe('4..9')
  })
})

describe('product edits', () => {
  it('sends nothing when nothing moved, also when a value is typed back', () => {
    expect(productChanges(product, EMPTY_DRAFT).count).toBe(0)
    const back = { live: true, price: { a: '4499' }, mrp: {}, stock: { a: 0 } }
    expect(productChanges(product, back).count).toBe(0)
  })

  it('sends only the field and variant that changed', () => {
    const c = productChanges(product, { ...EMPTY_DRAFT, price: { a: '4299' } })
    expect(c.problems).toEqual([])
    expect(priceRows(c.prices)).toEqual([{ variantId: 'a', variant: { pricePaise: 429_900 } }])
  })

  it('clears MRP when emptied, but never a price', () => {
    const c = productChanges(product, { ...EMPTY_DRAFT, price: { a: '' }, mrp: { b: '' } })
    expect(c.problems).toEqual([{ variantId: 'a', field: 'price', key: 'needPrice' }])
    expect(priceRows(c.prices)[1]).toEqual({ variantId: 'b', variant: { mrpPaise: null } })
  })

  it('stops an MRP below the price', () => {
    const c = productChanges(product, { ...EMPTY_DRAFT, price: { a: '6000' } })
    expect(c.problems).toEqual([{ variantId: 'a', field: 'mrp', key: 'mrpBelow' }])
  })

  it('keeps stock as a change, and leaves out variants with no stock of their own', () => {
    const made = {
      ...base,
      id: 'c',
      components: [{ variantId: 'a', quantity: 2, productId: 'p', label: 'Hub' }],
    }
    const withPack: EditableProduct = { ...product, variants: [...product.variants, made] }
    const c = productChanges(withPack, { ...EMPTY_DRAFT, stock: { b: 5, c: 4 } })
    expect(c.stock).toEqual([{ variantId: 'b', delta: 5, from: 0 }])
  })

  it('keeps only the unsaved rest after a save that stopped half way', () => {
    const draft = { live: false, price: { a: '1' }, mrp: {}, stock: { a: 1, b: 2 } }
    expect(withoutSettled(draft, { title: true, live: true, prices: true, stock: ['a'] })).toEqual({
      price: {},
      mrp: {},
      stock: { b: 2 },
    })
  })

  it('counts a new name as one change, and the same name typed back as none', () => {
    const c = productChanges(product, { ...EMPTY_DRAFT, title: ' Glass pad XL ' })
    expect(c.title).toEqual({ from: 'Glass pad', to: 'Glass pad XL' })
    expect(c.count).toBe(1)
    expect(productChanges(product, { ...EMPTY_DRAFT, title: 'Glass pad' }).count).toBe(0)
    expect(productChanges(product, { ...EMPTY_DRAFT, title: '  ' }).title).toBeNull()
  })

  it('sends the name and the switch as one patch, with only what moved', () => {
    const named = productChanges(product, { ...EMPTY_DRAFT, title: 'Mouse' })
    expect(productPatch('p', named)).toEqual({ id: 'p', title: 'Mouse' })
    const both = productChanges(product, { ...EMPTY_DRAFT, title: 'Mouse', live: false })
    expect(productPatch('p', both)).toEqual({ id: 'p', title: 'Mouse', status: 'draft' })
    expect(productPatch('p', productChanges(product, EMPTY_DRAFT))).toBeNull()
  })

  it('keeps an unsaved name for the retry until the server took it', () => {
    const draft = { ...EMPTY_DRAFT, title: 'Mouse' }
    const settled = { title: false, live: true, prices: true, stock: [] }
    expect(withoutSettled(draft, settled).title).toBe('Mouse')
    expect(withoutSettled(draft, { ...settled, title: true }).title).toBeUndefined()
  })

  it('has every new name and delete word in Hindi too', () => {
    for (const key of Object.keys(productsCopy.name)) {
      expect(productsHi.name?.[key as keyof typeof productsCopy.name]).toBeTruthy()
    }
    for (const key of Object.keys(productsCopy.remove)) {
      expect(productsHi.remove?.[key as keyof typeof productsCopy.remove]).toBeTruthy()
    }
  })

  it('knows one price from several', () => {
    expect(samePrice(product.variants)).toBe(true)
    expect(
      samePrice([
        { ...base, id: 'a' },
        { ...base, id: 'b', pricePaise: 1 },
      ]),
    ).toBe(false)
  })

  it('offers only reasons that can be true', () => {
    expect(stockReasons([5])).not.toContain('damaged')
    expect(stockReasons([-1])).not.toContain('received')
    expect(stockReasons([5, -1])).toEqual(['correction'])
  })

  it('counts at the default location when it sells online, else the first that does', () => {
    const at = { name: '', isDefault: false, fulfilsOnlineOrders: true, priority: 0 }
    const shop = { ...at, id: 's', isDefault: true, priority: 9 }
    expect(homeLocation([{ ...at, id: 'w' }, shop])?.id).toBe('s')
    const offline = { ...shop, fulfilsOnlineOrders: false }
    expect(homeLocation([offline, { ...at, id: 'x', priority: 2 }, { ...at, id: 'w' }])?.id).toBe(
      'w',
    )
    expect(homeLocation([offline])).toBeNull()
  })
})

describe('answers', () => {
  it('is sure only when the server itself refused', () => {
    expect(isUnsure({ code: 'BAD_REQUEST', status: 400 })).toBe(false)
    expect(isUnsure(new TypeError('Network request failed'))).toBe(true)
    expect(isUnsure({ code: 'GATEWAY_TIMEOUT', status: 504 })).toBe(true)
  })
})

describe('product words', () => {
  it('says the stock in words', () => {
    const word = (n: number) => stockWords(n, 5, productsCopy).label
    expect([0, -2, 3, 42].map(word)).toEqual([
      'Out of stock',
      'Oversold by 2',
      '3 left',
      '42 in stock',
    ])
  })

  it('names items and prices', () => {
    expect(itemName('Dongle', 'Default')).toBe('Dongle')
    expect(itemName('Claw', 'Black')).toBe('Claw · Black')
    expect(priceRange(49_900, 99_900, productsCopy)).toBe('₹499 to ₹999')
    expect(percentOff(449_900, 549_900)).toBe(18)
    expect(percentOff(100, 100)).toBeNull()
  })
})
