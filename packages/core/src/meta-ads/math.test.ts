import { describe, expect, it } from 'vitest'
import {
  adsTrend,
  budgetHint,
  costPerOrder,
  returnPerRupee,
  suggestedBudget,
  withGst,
} from './math'

describe('Meta ads money', () => {
  it('adds 18% GST to what Meta bills', () => {
    expect(withGst(25_000_00)).toBe(29_500_00)
    expect(withGst(0)).toBe(0)
    // Rounds to the nearest paisa.
    expect(withGst(333)).toBe(393)
  })

  it('reads return per ₹1 and cost per order from the spend with GST', () => {
    const spend = withGst(10_000_00) // ₹11,800 really paid
    expect(returnPerRupee(59_000_00, spend)).toBe(5)
    expect(costPerOrder(spend, 4)).toBe(2_950_00)
  })

  it('has no ratio without spend or orders', () => {
    expect(returnPerRupee(1_000_00, 0)).toBeNull()
    expect(costPerOrder(1_000_00, 0)).toBeNull()
  })

  it('compares with the period before', () => {
    expect(adsTrend(112, 100)).toBe(12)
    expect(adsTrend(0, 0)).toBe(0)
    expect(adsTrend(5, 0)).toBeNull()
  })
})

describe('budget hints (last 7 days)', () => {
  const spend = withGst(1_000_00) // ₹1,180 with GST
  it('needs 3 orders before saying anything', () => {
    expect(budgetHint({ orders: 2, salesPaise: 100_000_00, spendWithGstPaise: spend })).toBe(
      'not_enough',
    )
  })

  it('says Raise at ₹3 back per ₹1 or more', () => {
    expect(budgetHint({ orders: 3, salesPaise: 3_540_00, spendWithGstPaise: spend })).toBe('raise')
  })

  it('says Keep between ₹1.5 and ₹3', () => {
    expect(budgetHint({ orders: 3, salesPaise: 3_539_00, spendWithGstPaise: spend })).toBe('keep')
    expect(budgetHint({ orders: 5, salesPaise: 1_770_00, spendWithGstPaise: spend })).toBe('keep')
  })

  it('says Lower under ₹1.5', () => {
    expect(budgetHint({ orders: 4, salesPaise: 1_769_00, spendWithGstPaise: spend })).toBe('lower')
  })

  it('uses the spend with GST, not the billed spend', () => {
    // ₹3,200 on ₹1,000 billed is 3.2x before GST but 2.71x of what was really paid.
    expect(budgetHint({ orders: 3, salesPaise: 3_200_00, spendWithGstPaise: spend })).toBe('keep')
  })

  it('suggests 20% steps, rounded to ₹10, only for Raise and Lower', () => {
    expect(suggestedBudget('raise', 300_00)).toBe(360_00)
    expect(suggestedBudget('lower', 150_00)).toBe(120_00)
    expect(suggestedBudget('keep', 300_00)).toBeNull()
    expect(suggestedBudget('raise', null)).toBeNull()
  })
})
