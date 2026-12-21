/** SOURCE OF TRUTH: the Replacement card's sum — WHAT: the lines and notes for the real case (#2601 for #1559), before and after the company's credit / WHY: the shown lines must add up to the one profit, and what is missing must be said */
import { describe, expect, it } from 'vitest'
import { orderReplacementContent } from '@/data/order-replacement'
import { replacementNotes, replacementProfitLines } from './replacement-lines'
import type { ReplacementView } from './use-order-replacement'

const copy = orderReplacementContent.card
const money = (paise: number) => `₹${(paise / 100).toFixed(2)}`
const none = {
  carriedOverPaise: 0,
  feesPaise: 0,
  supplierCreditPaise: 0,
  gstEstimated: false,
  noCostItems: [] as string[],
}

const profit = (creditPaise: number): NonNullable<ReplacementView['profit']> => ({
  orders: [
    {
      ...none,
      id: 'old',
      number: 1559,
      imported: true,
      salesPaise: 976_271,
      goodsPaise: 660_854,
      shippingPaise: 0,
      missing: ['imported_costs'],
      gstEstimated: true,
      estimated: false,
    },
    {
      ...none,
      id: 'new',
      number: 2601,
      imported: false,
      salesPaise: 0,
      carriedOverPaise: 1_149_900,
      goodsPaise: 724_275,
      shippingPaise: 12_200,
      supplierCreditPaise: creditPaise,
      missing: [],
      estimated: true,
    },
  ],
  supplierCreditPaise: creditPaise,
  profitPaise: -421_058 + creditPaise,
})

const view = (carriedOverPaise: number): ReplacementView =>
  ({
    isReplacement: true,
    link: { source: 'saved', orderId: 'new', replacesOrderId: 'old' },
    orders: [
      { id: 'old', number: 1559, totalPaise: 1_152_000, carriedOverPaise: null },
      { id: 'new', number: 2601, totalPaise: 1_149_900, carriedOverPaise },
    ],
    profit: profit(0),
    gst: null,
  }) as unknown as ReplacementView

describe('replacement card', () => {
  it('shows the loss and that no credit is recorded yet', () => {
    const lines = replacementProfitLines(profit(0), null, copy, money)
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ['Sale #1559, without GST', '₹9762.71'],
      ['Item cost #1559', '−₹6608.54'],
      ['Item cost #2601', '−₹7242.75'],
      ['Delivery, packing, insurance and messages #2601', '−₹122.00'],
      ["Company's credit", 'Not recorded yet'],
      ['Profit on both orders', '−₹4210.58'],
    ])
    expect(lines.at(-1)?.negative).toBe(true)
  })

  it('adds the company’s credit', () => {
    const lines = replacementProfitLines(profit(660_854), 660_854, copy, money)
    expect(lines.at(-2)?.value).toBe('+₹6608.54')
    expect(lines.at(-1)).toMatchObject({ value: '₹2397.96', negative: false })
  })

  it('says what is missing, and what still counts as a new sale', () => {
    expect(replacementNotes(view(1_149_900), copy, money)).toEqual([
      copy.missing.imported_costs(1559),
      copy.gstEstimated(1559),
      copy.estimated(2601),
    ])
    expect(replacementNotes(view(0), copy, money)[0]).toBe(copy.stillNew('₹11499.00', 2601))
  })

  it('names the item with no cost saved', () => {
    const p = profit(0)
    const [old, made] = p.orders
    if (!old || !made) throw new Error('two orders')
    const missing = { ...old, missing: ['item_cost' as const], noCostItems: ['Waizowl Skates'] }
    const notes = replacementNotes(
      { ...view(1_149_900), profit: { ...p, orders: [missing, made] } },
      copy,
      money,
    )
    expect(notes).toContain('No cost is saved for Waizowl Skates, so it counts as free.')
  })

  it('names a product on both orders once', () => {
    const p = profit(0)
    const noCost = { missing: ['item_cost' as const], noCostItems: ['Waizowl Skates'] }
    const both = p.orders.map((o) => ({ ...o, ...noCost }))
    const notes = replacementNotes(
      { ...view(1_149_900), profit: { ...p, orders: both } },
      copy,
      money,
    )
    expect(notes.filter((n) => n.includes('Waizowl Skates'))).toHaveLength(1)
  })
})
