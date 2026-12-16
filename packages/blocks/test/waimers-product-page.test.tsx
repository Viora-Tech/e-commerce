import { IS_BOLD, type RichTextValue } from '@commerce/richtext'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type AccessoryRule, pickAccessories, ruleFor } from '../src/accessory-rules'
import KitProductFolds from '../src/components/blocks-kit/product-page/kit-product-folds'
import KitProductSpecs from '../src/components/blocks-kit/product-page/kit-product-specs'
import KitProductUpi from '../src/components/blocks-kit/product-page/kit-product-upi'
import {
  type ProductScope,
  ProductScopeContext,
} from '../src/components/blocks-theme/blocks-product-scope'
import { upiPricePaise } from '../src/components/product-payment-signals'
import { addWithExtras, extrasOf, onExtrasTaken, setExtra } from '../src/product-extras'
import { labelRow, writeUp } from '../src/write-up'

const rule = (over: Partial<AccessoryRule>): AccessoryRule => ({
  collection: '',
  titleHas: '',
  titleNot: '',
  alsoFrom: '',
  words: '',
  ...over,
})
const item = (title: string, inStock = true) => ({
  handle: title.toLowerCase().replaceAll(' ', '-'),
  title,
  inStock,
})

describe('what goes with a product', () => {
  it('takes the first rule that fits its collection and title', () => {
    const rules = [
      rule({ collection: 'mice', titleHas: 'wireless', titleNot: 'mini', words: 'a' }),
      rule({ collection: 'mice', words: 'b' }),
    ]
    const of = (title: string, collections = ['mice']) =>
      ruleFor(rules, { title, collections })?.words
    expect(of('Beast Wireless')).toBe('a')
    expect(of('Beast Wireless Mini')).toBe('b')
    expect(of('Desk pad', ['pads'])).toBeUndefined()
  })

  it('offers picks first, then one item a word, in stock, never barred or itself', () => {
    const pick = (over = {}) =>
      pickAccessories({
        product: { handle: 'pulsar-x2', title: 'Pulsar X2' },
        rule: rule({ words: 'skates, grip/tape, sleeve' }),
        picks: [item('Cable')],
        alsoFrom: [item('Old dongle', false), item('Dongle')],
        accessories: [
          item('Dot skates', false),
          item('Fox skates'),
          item('Big skates'),
          item('Wraith sleeve'),
          item('Black tape'),
        ],
        never: 'wraith sleeve | pulsar',
        limit: 5,
        ...over,
      })
    expect(pick()).toEqual(['cable', 'dongle', 'fox-skates', 'black-tape'])
    expect(pick({ never: '' })).toContain('wraith-sleeve')
    expect(pick({ limit: 2 })).toEqual(['cable', 'dongle'])
    expect(pick({ picks: [item('Pulsar X2')] })).not.toContain('pulsar-x2')
  })
})

describe('Add to cart with ticked accessories', () => {
  const extra = { productId: 'skates', variantId: 'skates-1', pricePaise: 59900 }
  beforeEach(() => setExtra('pad', 'skates', null))

  it('is the plain add to cart with nothing ticked', async () => {
    const add = vi.fn(async () => undefined)
    await addWithExtras('pad', add)('pad-1', 2)
    expect(add.mock.calls).toEqual([['pad-1', 2]])
  })

  it('adds the product, then one of each ticked item, and clears the ticks', async () => {
    const add = vi.fn(async () => undefined)
    const taken = vi.fn()
    const stop = onExtrasTaken(taken)
    setExtra('pad', 'skates', extra)
    await addWithExtras('pad', add)('pad-1', 2)
    stop()
    expect(add.mock.calls).toEqual([
      ['pad-1', 2],
      ['skates-1', 1],
    ])
    expect(extrasOf('pad')).toEqual([])
    expect(taken).toHaveBeenCalledOnce()
  })

  it('adds no accessory when the product is refused, and keeps a refused one ticked', async () => {
    setExtra('pad', 'skates', extra)
    const refuse = vi.fn(async () => ({ error: 'Sold out' }))
    expect(await addWithExtras('pad', refuse)('pad-1', 1)).toEqual({ error: 'Sold out' })
    expect(refuse).toHaveBeenCalledOnce()
    const half = vi.fn(async (id: string) => (id === 'pad-1' ? undefined : { error: 'Sold out' }))
    expect(await addWithExtras('pad', half)('pad-1', 1)).toBeUndefined()
    expect(extrasOf('pad')).toEqual([extra])
  })
})

describe('a description as numbered parts', () => {
  const text = (words: string, format = 0) => ({ type: 'text', text: words, format })
  const doc = (...children: object[]) =>
    ({ root: { type: 'root', children } }) as unknown as RichTextValue

  it('opens with the text before the first title, then a part per heading or bold line', () => {
    const out = writeUp(
      doc(
        { type: 'paragraph', children: [text('Hello')] },
        { type: 'paragraph', children: [] },
        { type: 'heading', tag: 'h2', children: [text('Shape')] },
        { type: 'paragraph', children: [text('Low and wide')] },
        {
          type: 'paragraph',
          children: [
            text('Specs', IS_BOLD),
            { type: 'linebreak' },
            text('- Weight: 52 g'),
            { type: 'linebreak' },
            text('Two skates'),
          ],
        },
      ),
    )
    expect(out.intro).toHaveLength(1)
    expect(out.parts.map((p) => p.title)).toEqual(['Shape', 'Specs'])
    expect(out.parts[0]?.nodes).toHaveLength(1)
    expect(out.parts[1]?.rows).toEqual([
      { label: 'Weight', value: '52 g' },
      { label: '', value: 'Two skates' },
    ])
  })

  it('skips a blank line', () => expect(labelRow(' - ')).toBeNull())
})

describe('the buy box pieces', () => {
  const field = (words: string) => ({ text: words, html: words })

  it('draw nothing for a product without the fields', () => {
    const none = renderToStaticMarkup(
      <KitProductSpecs fields={{}} lines="Weight | weight | weight" />,
    )
    expect(none).not.toContain('spec-grid__item')
    const rows = [{ title: 'In the box', field: 'box', text: null }]
    const folds = (fields: Record<string, { text: string; html: string }>) =>
      renderToStaticMarkup(
        <KitProductFolds rows={rows} fields={fields} specLines="" policies={[]} />,
      )
    expect(folds({})).not.toContain('<details')
    expect(folds({ box: field('One mouse') })).toContain('One mouse')
  })

  it('price with UPI is the price checkout charges, and only with a store discount', () => {
    const upi = (upiDiscount: object | null, variant: object = {}) =>
      renderToStaticMarkup(
        <ProductScopeContext
          value={
            {
              product: { handle: 'pad', title: 'Pad' },
              images: [],
              variant: { id: 'v', purchasable: true, pricePaise: 269900, ...variant },
              selling: { upiDiscount },
            } as unknown as ProductScope
          }
        >
          <KitProductUpi
            note=""
            heading="Pay with UPI"
            body="Steps"
            helpLabel=""
            helpLink=""
            previewPercent={0}
            editing={false}
          />
        </ProductScopeContext>,
      )
    const off = { type: 'percent', value: -200 } as const
    expect(upiPricePaise(269900, off)).toBe(264500)
    expect(upi(off)).toContain('2,645')
    expect(upi(null)).toBe('')
    expect(upi(off, { purchasable: false })).toBe('')
  })
})
