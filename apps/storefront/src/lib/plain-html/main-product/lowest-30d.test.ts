/** SOURCE OF TRUTH: plain product box "Lowest price in the last 30 days" — WHAT: the plain buy box draws the line under a rupee sale price only when the variant carries `lowest30dPaise` (Preferences > Sale prices on), and draws exactly as before without it / WHY: off by default; the Rust storefront hands such pages back, so the plain box must match React's `Price` (29 Dec 2026) */
import { describe, expect, it } from 'vitest'
import { mainProductHtml } from './html'
import { plainSettings } from './settings'
import type { PlainMainProductInput, PlainVariant } from './types'

const variant = (over: Partial<PlainVariant> = {}): PlainVariant => ({
  id: '01a2ffff-0000-7000-8000-00000000d001',
  title: 'Default Title',
  pricePaise: 199900,
  mrpPaise: 299900,
  available: 3,
  purchasable: true,
  optionValueIds: [],
  imageUrl: null,
  imageUrls: [],
  preorder: false,
  preorderRoom: null,
  ...over,
})

const input = (v: PlainVariant, pricing: PlainMainProductInput['pricing'] = null) =>
  ({
    product: {
      id: '01a2ffff-0000-7000-8000-00000000d0aa',
      handle: 'pad',
      title: 'Pad',
      vendor: null,
      productType: null,
      collection: null,
      images: [],
      options: [],
      variants: [v],
      fields: {},
    },
    settings: plainSettings({ id: 'main' }, null),
    upiDiscount: null,
    moneyFormat: null,
    policyPanels: [],
    launch: null,
    preorder: null,
    pricing,
    notSoldHere: false,
  }) satisfies PlainMainProductInput

const LINE = 'Lowest price in the last 30 days'

describe('plain product box: lowest price in the last 30 days', () => {
  it('draws the line under a sale price when the variant carries it', () => {
    const html = mainProductHtml(input(variant({ lowest30dPaise: 189900 })))
    expect(html).toMatch(/<span class="price__lowest">Lowest price in the last 30 days: [^<]*1,899/)
  })

  it('is byte for byte the old box without the value', () => {
    const before = mainProductHtml(input(variant()))
    expect(before).not.toContain(LINE)
    expect(mainProductHtml(input(variant({ lowest30dPaise: undefined })))).toBe(before)
  })

  it('never draws it without a sale or in a market price', () => {
    expect(
      mainProductHtml(input(variant({ mrpPaise: null, lowest30dPaise: 189900 }))),
    ).not.toContain(LINE)
    const usd = { currency: 'USD', rate: 0.012, adjustmentBp: 0, rounding: 'x99' } as const
    expect(mainProductHtml(input(variant({ lowest30dPaise: 189900 }), usd))).not.toContain(LINE)
  })
})
