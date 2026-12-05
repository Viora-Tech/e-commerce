import { describe, expect, it } from 'vitest'
import {
  isSnapmintMerchantId,
  parseSnapmintPlanTerms,
  snapmintMerchantScriptUrl,
  snapmintPlansFor,
} from '../src/offer'

/** The plans line as Snapmint's merchant widget script writes it (live merchant 6241, 5 Dec 2026). */
const SCRIPT = `var snapOptions = {
    mid: '6241',
    isExpress: 'false',
    plans: JSON.parse('[{\\"tenure\\":\\"3\\",\\"dpPercent\\":\\"25\\",\\"minAmount\\":\\"199\\",\\"maxAmount\\":\\"100000\\",\\"emiPercent\\":\\"25\\"},{\\"tenure\\":\\"6\\",\\"dpPercent\\":\\"25\\",\\"minAmount\\":\\"5000\\",\\"maxAmount\\":\\"100000\\",\\"emiPercent\\":\\"12.54\\"}]'),
    apiDomain: 'https://api.snapmint.com',
};`

const SANDBOX = `plans: JSON.parse('[{\\"tenure\\":\\"2\\",\\"dpPercent\\":\\"33.33\\",\\"minAmount\\":\\"199\\",\\"maxAmount\\":\\"100000\\",\\"emiPercent\\":\\"33.33\\"}]'),`

describe("reading Snapmint's merchant script", () => {
  it('reads the plans', () => {
    expect(parseSnapmintPlanTerms(SCRIPT)).toEqual([
      {
        months: 3,
        downPaymentPercent: 25,
        instalmentPercent: 25,
        minRupees: 199,
        maxRupees: 100_000,
      },
      {
        months: 6,
        downPaymentPercent: 25,
        instalmentPercent: 12.54,
        minRupees: 5_000,
        maxRupees: 100_000,
      },
    ])
  })

  it('gives null for a script without plans, broken JSON or no usable plan', () => {
    expect(parseSnapmintPlanTerms('')).toBeNull()
    expect(parseSnapmintPlanTerms('var x = 1')).toBeNull()
    expect(parseSnapmintPlanTerms("plans: JSON.parse('[{not json')")).toBeNull()
    expect(parseSnapmintPlanTerms("plans: JSON.parse('{}')")).toBeNull()
    expect(
      parseSnapmintPlanTerms(
        `plans: JSON.parse('[{\\"tenure\\":\\"0\\",\\"dpPercent\\":\\"25\\",\\"maxAmount\\":\\"9\\",\\"emiPercent\\":\\"25\\"}]')`,
      ),
    ).toBeNull()
  })

  it('drops only the broken entries', () => {
    const mixed = `plans: JSON.parse('[{\\"tenure\\":\\"3\\",\\"dpPercent\\":\\"x\\"},{\\"tenure\\":\\"2\\",\\"dpPercent\\":\\"0\\",\\"minAmount\\":\\"\\",\\"maxAmount\\":\\"5000\\",\\"emiPercent\\":\\"50\\"}]')`
    expect(parseSnapmintPlanTerms(mixed)).toEqual([
      { months: 2, downPaymentPercent: 0, instalmentPercent: 50, minRupees: 0, maxRupees: 5_000 },
    ])
  })

  it('builds the script URL only from a plain merchant id', () => {
    expect(snapmintMerchantScriptUrl('2025')).toBe(
      'https://checkout-merchant.snapmint.com/js/v1/2025',
    )
    expect(isSnapmintMerchantId('6241')).toBe(true)
    expect(isSnapmintMerchantId('../x')).toBe(false)
    expect(isSnapmintMerchantId('')).toBe(false)
    expect(isSnapmintMerchantId(null)).toBe(false)
  })
})

describe('Snapmint plan math', () => {
  const terms = parseSnapmintPlanTerms(SCRIPT) ?? []

  it('₹12,000: a quarter now, then no-cost 3 months or a costed 6 months', () => {
    expect(snapmintPlansFor(1_200_000, terms)).toEqual([
      {
        months: 3,
        monthlyPaise: 300_000,
        downPaymentPaise: 300_000,
        noCost: true,
        extraPaise: null,
      },
      {
        // 25% + 6 × 12.54% = 100.24%: ₹28.80 more, shown in whole rupees as Snapmint does.
        months: 6,
        monthlyPaise: 150_500,
        downPaymentPaise: 300_000,
        noCost: false,
        extraPaise: 2_900,
      },
    ])
  })

  it('rounds to whole rupees like Snapmint’s widget', () => {
    const [plan] = snapmintPlansFor(99_900, terms)
    expect(plan).toMatchObject({ months: 3, monthlyPaise: 25_000, downPaymentPaise: 25_000 })
  })

  it('offers only the plans whose price range takes the price', () => {
    expect(snapmintPlansFor(400_000, terms).map((p) => p.months)).toEqual([3])
    expect(snapmintPlansFor(500_000, terms).map((p) => p.months)).toEqual([3, 6])
    expect(snapmintPlansFor(19_800, terms)).toEqual([])
    expect(snapmintPlansFor(10_000_100, terms)).toEqual([])
    expect(snapmintPlansFor(0, terms)).toEqual([])
  })

  it('counts two-decimal thirds as no cost (Snapmint sandbox: a third now, two months)', () => {
    const [plan] = snapmintPlansFor(300_000, parseSnapmintPlanTerms(SANDBOX) ?? [])
    expect(plan).toEqual({
      months: 2,
      monthlyPaise: 100_000,
      downPaymentPaise: 100_000,
      noCost: true,
      extraPaise: null,
    })
  })

  it('has no down payment when Snapmint asks for none', () => {
    const [plan] = snapmintPlansFor(600_000, [
      {
        months: 3,
        downPaymentPercent: 0,
        instalmentPercent: 33.34,
        minRupees: 0,
        maxRupees: 10_000,
      },
    ])
    expect(plan?.downPaymentPaise).toBeNull()
    expect(plan?.monthlyPaise).toBe(200_000)
  })
})
