import { describe, expect, it } from 'vitest'
import {
  applyDraftContract,
  type DraftContractTerms,
  NOTHING_APPLIED,
} from './draft-contract-state'
import { type DraftLine, emptyDraft } from './draft-form-state'

const line = (key: string, unitPricePaise: number): DraftLine => ({
  key,
  variantId: key,
  title: key,
  variantTitle: '',
  sku: null,
  quantity: 1,
  unitPricePaise,
  giftCard: false,
})
const terms: DraftContractTerms = {
  contractId: 'c1',
  name: 'Supply agreement',
  companyId: 'co1',
  companyName: 'Example Traders',
  paymentTerms: 'net_30',
  priceListName: 'Wholesale',
  prices: [{ variantId: 'a', pricePaise: 800 }],
}
const form = (lines: DraftLine[], paymentTerms = '') => ({ ...emptyDraft(), lines, paymentTerms })

describe('a signed contract on a new draft order', () => {
  it('fills the payment terms and prices the products it covers', () => {
    const r = applyDraftContract(form([line('a', 1000), line('b', 500)]), NOTHING_APPLIED, terms, {
      a: 1000,
      b: 500,
    })
    expect(r.next?.paymentTerms).toBe('net_30')
    expect(r.next?.lines?.map((l) => l.unitPricePaise)).toEqual([800, 500])
  })

  it('leaves what the staff picked or typed', () => {
    const first = applyDraftContract(form([line('a', 1000)], 'net_7'), NOTHING_APPLIED, terms, {
      a: 1000,
    })
    expect(first.next?.paymentTerms).toBe('net_7')
    // Changed by hand afterwards: a later answer does not put the price back.
    const later = applyDraftContract(form([line('a', 900)]), first.applied, terms, { a: 900 })
    expect(later.next).toBeNull()
    // Typed while the answer was on its way.
    const typed = applyDraftContract(form([line('a', 900)], 'net_7'), NOTHING_APPLIED, terms, {
      a: 1000,
    })
    expect(typed.next).toBeNull()
  })

  it('prices a line that was taken off and added again', () => {
    const first = applyDraftContract(form([line('a', 1000)]), NOTHING_APPLIED, terms, { a: 1000 })
    const empty = applyDraftContract(form([], 'net_30'), first.applied, terms, {})
    const again = applyDraftContract(form([line('a', 1000)], 'net_30'), empty.applied, terms, {
      a: 1000,
    })
    expect(again.next?.lines?.[0]?.unitPricePaise).toBe(800)
  })

  it('takes both back for a customer without a contract', () => {
    const first = applyDraftContract(form([line('a', 1000)]), NOTHING_APPLIED, terms, { a: 1000 })
    const r = applyDraftContract(form([line('a', 800)], 'net_30'), first.applied, null, { a: 800 })
    expect(r.next?.paymentTerms).toBe('')
    expect(r.next?.lines?.[0]?.unitPricePaise).toBe(1000)
    expect(applyDraftContract(form([line('a', 1000)]), NOTHING_APPLIED, null, {}).next).toBeNull()
  })
})
