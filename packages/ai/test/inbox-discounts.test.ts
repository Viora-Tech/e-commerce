import { describe, expect, it } from 'vitest'
import { inboxAgentContent, inboxAgentInstructions } from '../src/inbox-agent'
import { inboxSuggestContent, inboxSuggestInstructions } from '../src/inbox-assist'
import {
  ACTIVE_DISCOUNTS_RULE,
  discountLine,
  discountLines,
  type InboxAiDiscount,
  namesCode,
} from '../src/inbox-discounts'

const holiday: InboxAiDiscount = {
  code: 'HOLIDAY',
  type: 'order',
  method: 'fixed',
  value: 50_000,
  perProductValues: false,
  appliesTo: 'all',
  targets: [],
  moreTargets: 0,
  minSubtotalPaise: 349_900,
  minQuantity: null,
  firstOrderOnly: false,
  usesPerShopper: 1,
  someMarketsOnly: false,
  endsOn: null,
}

const text = (parts: { type: string; text?: string }[]) =>
  parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n')

describe('discountLine', () => {
  // apps/api-rs inbox_ai.rs `discount_lines_like_ts` checks the same strings.
  it('words a fixed code with its real terms', () => {
    expect(discountLine(holiday)).toBe(
      '- HOLIDAY | ₹500 off on the order | minimum order ₹3,499 | once per shopper | no end date',
    )
  })

  it('words a percent code on collections, first order only, with an end date', () => {
    expect(
      discountLine({
        ...holiday,
        code: 'MICE12',
        type: 'products',
        method: 'percent',
        value: 1250,
        appliesTo: 'collections',
        targets: ['Mice'],
        moreTargets: 2,
        minSubtotalPaise: null,
        firstOrderOnly: true,
        usesPerShopper: null,
        someMarketsOnly: true,
        endsOn: '2027-01-31',
      }),
    ).toBe(
      '- MICE12 | 12.5% off on collections: Mice and 2 more | first order only | some countries only | ends 2027-01-31',
    )
  })

  it('words free shipping and product lists', () => {
    expect(
      discountLine({ ...holiday, type: 'shipping', method: 'free_shipping', value: 0 }),
    ).toContain('free shipping on the order')
    expect(
      discountLine({
        ...holiday,
        type: 'products',
        appliesTo: 'products',
        targets: ['Blue Kurta'],
      }),
    ).toContain('₹500 off on: Blue Kurta')
  })

  it('says so when there is no code', () => {
    expect(discountLines([])).toEqual(['ACTIVE DISCOUNTS', '(none: no code to share right now)'])
  })
})

describe('namesCode', () => {
  it('finds a code as a whole word in any case', () => {
    expect(namesCode('Use welcome100 at checkout.', 'WELCOME100')).toBe(true)
    expect(namesCode('Code: HOLIDAY', 'HOLIDAY')).toBe(true)
    expect(namesCode('THANKS-AB12 हिंदी', 'THANKS-AB12')).toBe(true)
  })

  it('does not match inside a longer word', () => {
    expect(namesCode('Our wholesale prices', 'SALE')).toBe(false)
    expect(namesCode('WELCOME1000', 'WELCOME100')).toBe(false)
    expect(namesCode('anything', '')).toBe(false)
  })
})

describe('ACTIVE DISCOUNTS in the prompts', () => {
  const assist = {
    knowledge: '',
    policies: [],
    shipping: [],
    products: [],
    viewing: null,
    orders: null,
    cart: null,
    thread: [{ from: 'shopper' as const, text: 'any discount codes' }],
    search: [
      {
        source: 'Past team reply (shopper asked)',
        title: 'coupon?',
        text: 'Use WELCOME50 for 5% off',
      },
    ],
  }

  it('staff drafts: the block sits before store search and the rule is in the instructions', () => {
    const out = text(inboxSuggestContent({ ...assist, discounts: [holiday] }))
    expect(out).toContain(`ACTIVE DISCOUNTS\n${discountLine(holiday)}\nSTORE SEARCH`)
    expect(inboxSuggestInstructions('Shop')).toContain(ACTIVE_DISCOUNTS_RULE)
    expect(inboxSuggestInstructions('Shop')).toContain('shipping rates, active discounts, store')
  })

  it('staff drafts: an empty list still says there is no code, so an old one cannot win', () => {
    expect(text(inboxSuggestContent({ ...assist, discounts: [] }))).toContain(
      'ACTIVE DISCOUNTS\n(none: no code to share right now)',
    )
    expect(text(inboxSuggestContent(assist))).not.toContain('ACTIVE DISCOUNTS')
  })

  it('shopper agent: the block sits after the policies, before the products', () => {
    const out = text(
      inboxAgentContent({
        knowledge: '',
        answers: [],
        voice: '',
        policies: [{ title: 'Terms', body: 'Terms apply.' }],
        discounts: [holiday],
        products: [],
        orders: null,
        pastAnswers: [{ question: 'coupon?', answer: 'Use WELCOME50' }],
        thread: [{ from: 'shopper', text: 'any discount codes' }],
      }),
    )
    expect(out).toContain(
      `"""Terms apply."""\nACTIVE DISCOUNTS\n${discountLine(holiday)}\nSTORE PRODUCTS`,
    )
    expect(inboxAgentInstructions('Shop')).toContain(ACTIVE_DISCOUNTS_RULE)
  })
})
