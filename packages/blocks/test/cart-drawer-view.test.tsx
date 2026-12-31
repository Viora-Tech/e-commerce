/** SOURCE OF TRUTH: tests for the Cart drawer's shared view — WHAT: a switched-off section draws nowhere, the cart lines' side padding is on a div (the storefront's `ul` reset), the empty cart's picks are one row with no option select, Cart summary shows only its note, and the per-open pick from the automatic pool / WHY: the storefront drawer and the editor preview render this one component (owner review, 8 Dec 2026) */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import CartDrawerSide from '../src/components/cart-upsell/cart-drawer-side'
import CartDrawerView from '../src/components/cart-upsell/cart-drawer-view'
import type {
  DrawerActions,
  DrawerData,
  DrawerLook,
  DrawerSectionKey,
  DrawerTier,
  DrawerUpsell,
} from '../src/components/cart-upsell/cart-upsell-types'
import {
  footerSections,
  lineKeys,
  pickShownUpsells,
  sectionShown,
  withAddingLines,
} from '../src/components/cart-upsell/drawer-rules'

const KEYS: DrawerSectionKey[] = [
  'settings',
  'announcement',
  'timer',
  'rewards',
  'recommendations',
  'lineItems',
  'upsells',
  'subtotal',
  'checkout',
]

const lookWith = (off: DrawerSectionKey[] = []): DrawerLook => ({
  sections: KEYS.map((key) => ({ key, enabled: !off.includes(key) })),
  settings: {
    layout: 'classic',
    position: 'right',
    style: 'attached',
    widthRem: 26,
    radiusRem: 0.75,
    title: 'Your cart',
    showCount: true,
    emptyTitle: 'Your cart is empty',
    emptyButton: 'Shop now',
    emptyUrl: '/',
  },
  design: { overlayOpacity: 0.4 },
  announcement: { text: 'Free shipping today' },
  rewards: { showOnEmpty: false },
  upsells: {
    layout: 'list',
    placement: 'inside',
    showRating: false,
    title: 'You may also like',
    buttonText: 'Add',
    emptyCart: true,
    emptyTitle: 'Popular picks',
  },
  lineItems: { variantSwitch: true, compareAt: true, lineSavings: true },
  footer: {
    codeLinkText: 'Have a discount code?',
    savingsText: 'You save {amount}',
    trustText: '',
    paymentIcons: [],
    checkoutText: 'Checkout',
    note: 'Shipping and taxes worked out at checkout',
  },
  notes: { title: 'Notes', placeholder: '' },
  custom: { css: '', html: '' },
  timer: { minutes: 15, text: 'Your items are reserved for {time}', end: 'hide', endText: '' },
})

const upsell = (n: number, variants = 1): DrawerUpsell => ({
  productId: `p${n}`,
  handle: `p${n}`,
  title: `Product ${n}`,
  imageUrl: null,
  compareAtPaise: null,
  variants: Array.from({ length: variants }, (_, i) => ({
    id: `p${n}-v${i}`,
    title: `Speed / ${20 + i}`,
    pricePaise: 100_000,
    available: true,
  })),
})

const dataWith = (lines: number, upsells: DrawerUpsell[] = []): DrawerData => ({
  lines: Array.from({ length: lines }, (_, i) => ({
    id: `l${i}`,
    variantId: `v${i}`,
    productId: `lp${i}`,
    handle: `lp${i}`,
    title: `Line ${i}`,
    variantTitle: null,
    imageUrl: null,
    quantity: 1,
    unitPricePaise: 3_799_700,
    linePaise: 3_799_700,
    compareAtPaise: null,
    available: 5,
    variants: [],
  })),
  itemCount: lines,
  subtotalPaise: 3_799_700 * lines,
  discounts: [],
  discountPaise: 0,
  code: null,
  codeRejected: false,
  freeShipping: false,
  totalPaise: 3_799_700 * lines,
  savingsPaise: 0,
  rewards: null,
  upsells,
  addons: [],
})

const NO_ACTIONS: DrawerActions = {
  onClose: () => undefined,
  onQuantity: () => undefined,
  onSwapVariant: () => undefined,
  onAdd: () => undefined,
  onApplyCode: async () => null,
  onRemoveCode: () => undefined,
}

const render = (look: DrawerLook, data: DrawerData, preview = true) =>
  renderToStaticMarkup(
    <CartDrawerView
      look={look}
      data={data}
      pending={false}
      actions={NO_ACTIONS}
      preview={preview}
    />,
  )

describe('Cart drawer view', () => {
  it('draws the countdown when on and nowhere when switched off', () => {
    expect(render(lookWith(), dataWith(1))).toContain('Your items are reserved for 15:00')
    expect(render(lookWith(['timer']), dataWith(1))).not.toContain('Your items are reserved')
    expect(render(lookWith(['timer']), dataWith(1), false)).not.toContain('reserved')
  })

  it('hides every switched-off section by the same rule', () => {
    const html = render(lookWith(['announcement', 'subtotal', 'upsells']), dataWith(1, [upsell(1)]))
    expect(html).not.toContain('Free shipping today')
    expect(html).not.toContain('Shipping and taxes worked out at checkout')
    expect(html).not.toContain('You may also like')
    expect(sectionShown(lookWith(['rewards']), 'rewards')).toBe(false)
  })

  it('pads the cart lines on a wrapper div, not on the ul', () => {
    expect(render(lookWith(), dataWith(1))).toContain(
      '<div class="px-4"><ul class="m-0 list-none p-0">',
    )
  })

  it('shows the Cart summary note without a second subtotal amount', () => {
    const html = render(lookWith(), dataWith(1))
    expect(html).toContain('Shipping and taxes worked out at checkout')
    expect(html).not.toContain('Subtotal')
  })

  it('draws the empty cart picks without an option select', () => {
    const html = render(lookWith(), dataWith(0, [upsell(1, 3)]))
    expect(html).toContain('Popular picks')
    expect(html).not.toContain('<select')
    expect(html).not.toContain('Speed / 21')
  })
})

describe('an add the cart refused', () => {
  const refusedHtml = (data: DrawerData, variantId: string, side = false) =>
    renderToStaticMarkup(
      side ? (
        <CartDrawerSide
          look={lookWith()}
          data={data}
          pending={false}
          onAdd={() => undefined}
          refused={{ variantId, text: 'Sold out just now.' }}
        />
      ) : (
        <CartDrawerView
          look={lookWith()}
          data={data}
          pending={false}
          actions={NO_ACTIONS}
          refused={{ variantId, text: 'Sold out just now.' }}
        />
      ),
    )
  const alerts = (html: string) => html.match(/role="alert"[^>]*>Sold out just now\./g) ?? []

  it('says why on the pressed upsell card only, inside the drawer and beside it', () => {
    const data = dataWith(1, [upsell(1), upsell(2)])
    const html = refusedHtml(data, 'p2-v0')
    expect(alerts(html)).toHaveLength(1)
    expect(html.indexOf('role="alert"')).toBeGreaterThan(html.indexOf('Product 2'))
    expect(alerts(refusedHtml(data, 'p2-v0', true))).toHaveLength(1)
  })

  it('says why under the gift button and under an extra', () => {
    const gift: DrawerTier = {
      id: 't1',
      kind: 'gift',
      label: 'Free gift',
      reached: true,
      applied: false,
      superseded: false,
      giftInCart: false,
      giftVariantId: 'g1',
      positionPercent: 100,
      remaining: 0,
      beforeText: '',
      afterText: '',
    } as DrawerTier
    const data: DrawerData = {
      ...dataWith(1),
      rewards: { goal: 'amount', tiers: [gift], nextId: null, fillPercent: 100, doneText: '' },
      addons: [
        {
          id: 'a1',
          kind: 'item',
          variantId: 'x1',
          title: 'Gift wrap',
          description: '',
          pricePaise: 100,
          available: true,
          lineId: null,
        },
      ],
    } as unknown as DrawerData
    expect(alerts(refusedHtml(data, 'g1'))).toHaveLength(1)
    const look = lookWith()
    look.sections.push({ key: 'addons', enabled: true })
    const html = renderToStaticMarkup(
      <CartDrawerView
        look={look}
        data={data}
        pending={false}
        actions={NO_ACTIONS}
        refused={{ variantId: 'x1', text: 'Sold out just now.' }}
      />,
    )
    expect(alerts(html)).toHaveLength(1)
  })
})

describe('Cart drawer footer order (owner, 12 Dec 2026)', () => {
  const footerLook = (keys: DrawerSectionKey[]): DrawerLook => {
    const look = lookWith()
    return {
      ...look,
      sections: keys.map((key) => ({ key, enabled: true })),
      footer: {
        ...look.footer,
        trustText: 'Secure checkout',
        paymentIcons: ['upi'],
        note: "Don't Sleep On It, Shop Now!",
      },
    }
  }
  const withCode = (): DrawerData => ({
    ...dataWith(1),
    discounts: [{ label: 'SAVE10', code: 'SAVE10', amountPaise: 10_000 }],
  })

  it('puts Trust badges and Payment icons below Checkout, wherever they were set', () => {
    expect(footerSections(['trust', 'paymentIcons', 'savings', 'checkout']).keys).toEqual([
      'savings',
      'checkout',
      'trust',
      'paymentIcons',
    ])
    const html = render(footerLook(['lineItems', 'trust', 'paymentIcons', 'checkout']), dataWith(1))
    expect(html.indexOf('Checkout')).toBeLessThan(html.indexOf('Secure checkout'))
  })

  it('draws the summary note under the discounts, just above the Checkout button', () => {
    const { keys, noteInCheckout } = footerSections(['subtotal', 'discountCode', 'checkout'])
    expect(keys).toEqual(['discountCode', 'checkout'])
    expect(noteInCheckout).toBe(true)
    const html = render(footerLook(['lineItems', 'subtotal', 'checkout']), withCode())
    const note = html.indexOf('Don&#x27;t Sleep On It, Shop Now!')
    expect(note).toBeGreaterThan(html.indexOf('SAVE10'))
    expect(note).toBeLessThan(html.indexOf('href="/checkout"'))
  })

  it('keeps the merchant order when Checkout is switched off', () => {
    expect(footerSections(['trust', 'subtotal'])).toEqual({
      keys: ['trust', 'subtotal'],
      noteInCheckout: false,
    })
  })
})

describe('a pre-order suggestion', () => {
  const withVariants = (...variants: DrawerUpsell['variants']): DrawerUpsell => ({
    ...upsell(1),
    variants,
  })
  const stocked = { id: 's', title: 'In stock', pricePaise: 100_000, available: true }
  const ahead = (preorder: { shipDate: string | null; note: string | null }) => ({
    id: 'p',
    title: 'Later',
    pricePaise: 90_000,
    available: true,
    preorder,
  })

  it('says Pre-order, its price and when it ships', () => {
    const card = withVariants(ahead({ shipDate: '2027-01-30T06:30:00.000Z', note: 'No returns' }))
    const html = render(lookWith(), dataWith(1, [card]))
    expect(html).toContain('>Pre-order<')
    expect(html).toContain('₹900')
    expect(html).toMatch(/Expected to ship [^<]*Jan[^<]*2027/)
  })

  it('shows the shop’s note without a ship date', () => {
    const card = withVariants(ahead({ shipDate: null, note: 'Arrives in a few weeks' }))
    expect(render(lookWith(), dataWith(0, [card]))).toContain('Arrives in a few weeks')
  })

  it('starts on the variant in stock', () => {
    const card = withVariants(ahead({ shipDate: null, note: null }), stocked)
    const html = render(lookWith(), dataWith(0, [card]))
    expect(html).not.toContain('>Pre-order<')
    expect(html).toContain('₹1,000')
  })
})

describe('pickShownUpsells', () => {
  const pool = Array.from({ length: 12 }, (_, i) => upsell(i))

  it('keeps the cards as sent without a pick count', () => {
    const data = dataWith(0, pool.slice(0, 3))
    expect(pickShownUpsells(data)).toBe(data)
  })

  it('shows pickCount cards of the pool, different with different draws', () => {
    const data = { ...dataWith(0, pool), pickCount: 3 }
    const a = pickShownUpsells(data, () => 0)
    const b = pickShownUpsells(data, () => 0.99)
    expect(a.upsells).toHaveLength(3)
    expect(b.upsells).toHaveLength(3)
    expect(a.upsells.map((u) => u.productId)).not.toEqual(b.upsells.map((u) => u.productId))
    expect(new Set(a.upsells.map((u) => u.productId)).size).toBe(3)
  })
})

describe('an add on its way (instant drawer, 31 Dec 2026)', () => {
  const add = { variantId: 'v9', title: 'Glass pad', quantity: 2, linePaise: 500_000 }

  it('puts a new line at the end and folds a known variant into its line', () => {
    const known = dataWith(2).lines
    const fresh = withAddingLines(known, [add])
    expect(fresh.map((l) => l.variantId)).toEqual(['v0', 'v1', 'v9'])
    expect(fresh[2]).toMatchObject({ title: 'Glass pad', quantity: 2, linePaise: 500_000 })
    const more = withAddingLines(known, [{ ...add, variantId: 'v1', linePaise: null }])
    expect(more).toHaveLength(2)
    expect(more[1]).toMatchObject({ quantity: 3, linePaise: 3 * 3_799_700 })
  })

  it('keys the first line of a variant by the variant, so the real line takes its place', () => {
    const lines = withAddingLines([], [add])
    expect(lineKeys(lines)).toEqual(['v9'])
    expect(lineKeys(dataWith(1).lines)).toEqual(['v0'])
  })

  it('draws the line, placeholders for the rest, and the page price when paise are unknown', () => {
    const html = renderToStaticMarkup(
      <CartDrawerView
        look={lookWith()}
        data={null}
        pending={false}
        actions={NO_ACTIONS}
        adding={[{ ...add, linePaise: null, priceText: 'Rs. 2,499' }]}
      />,
    )
    expect(html).toContain('data-cu-line="v9"')
    expect(html).toContain('Rs. 2,499')
    expect(html).toContain('data-slot="skeleton"')
    expect(html).not.toContain('Loading your cart')
  })

  it('offers Checkout and the cart page instead of placeholders when the read failed', () => {
    const html = renderToStaticMarkup(
      <CartDrawerView
        look={lookWith()}
        data={null}
        failed
        pending={false}
        actions={NO_ACTIONS}
        adding={[add]}
      />,
    )
    expect(html).toContain('data-cu-line="v9"')
    expect(html).not.toContain('data-slot="skeleton"')
    expect(html).toContain('href="/checkout"')
    expect(html).toContain('href="/cart"')
    expect(html).not.toContain('could not load')
  })
})
