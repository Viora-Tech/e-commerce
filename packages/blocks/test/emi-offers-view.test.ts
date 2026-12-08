import { describe, expect, it } from 'vitest'
import type {
  EmiOffersContext,
  EmiPlan,
  EmiProviderOffer,
} from '../src/app-blocks/emi-offers-types'
import {
  bankGroups,
  bankName,
  cheapestPlan,
  EMI_PAY_CHOICES,
  emiCheckoutHref,
  emiMarks,
  emiPayChoice,
  emiTabs,
  firstTab,
  formatRupees,
  planInterestPaise,
  planTotalPaise,
  showsNoExtraCost,
  wholeRupeesPaise,
} from '../src/app-blocks/emi-offers-view'

const plan = (months: number, monthlyPaise: number, extra: Partial<EmiPlan> = {}): EmiPlan => ({
  months,
  monthlyPaise,
  downPaymentPaise: null,
  noCost: null,
  extraPaise: null,
  ...extra,
})

const provider = (
  id: EmiProviderOffer['id'],
  plans: EmiPlan[],
  estimate = false,
): EmiProviderOffer => ({
  id,
  plans,
  estimate,
  monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
  razorpayKeyId: null,
})

const offer = (providers: EmiProviderOffer[], cheapest = providers[0]?.id): EmiOffersContext => ({
  amountPaise: 269_900,
  monthlyPaise: Math.min(...providers.map((p) => p.monthlyPaise)),
  cheapest: cheapest ?? 'razorpay',
  providers,
})

// Snapmint's real terms for ₹2,699: 25% today, then 25% a month for 3 months (no cost), and
// a 6-month plan that adds ₹106.
const snapmint = provider('snapmint', [
  plan(3, 67_500, { downPaymentPaise: 67_500, noCost: true }),
  plan(6, 35_500, { downPaymentPaise: 67_500, noCost: false, extraPaise: 10_600 }),
])
const snapmintNoCost = provider('snapmint', [
  plan(3, 67_500, { downPaymentPaise: 67_500, noCost: true }),
])
const razorpay = provider('razorpay', [plan(3, 89_967), plan(6, 44_983), plan(12, 22_492)], true)

describe('EMI card and sheet', () => {
  it('rounds to the nearest whole rupee with Indian grouping', () => {
    expect(wholeRupeesPaise(22_492)).toBe(22_500)
    expect(wholeRupeesPaise(22_449)).toBe(22_400)
    expect(wholeRupeesPaise(22_450)).toBe(22_500)
    expect(formatRupees(22_492)).toBe('₹225')
    expect(formatRupees(269_900)).toBe('₹2,699')
    expect(formatRupees(12_345_678)).toBe('₹1,23,457')
    expect(formatRupees(0)).toBe('₹0')
  })

  it('totals a plan in whole rupees without contradicting "No extra cost"', () => {
    // 33.33% today and twice a month: the parts round to ₹900 each, the plan still costs ₹2,699.
    const noCost = plan(2, 90_000, { downPaymentPaise: 90_000, noCost: true })
    expect(planTotalPaise(noCost, 269_900)).toBe(269_900)
    const extra = plan(6, 35_500, { downPaymentPaise: 67_500, noCost: false, extraPaise: 10_600 })
    expect(planTotalPaise(extra, 269_900)).toBe(280_500)
    expect(planTotalPaise(plan(12, 22_492), 269_900)).toBe(270_000)
  })

  it('names the cheapest provider’s lowest monthly plan', () => {
    const pick = cheapestPlan(offer([snapmint, razorpay], 'razorpay'))
    expect(pick?.provider.id).toBe('razorpay')
    expect(pick?.plan.months).toBe(12)
    expect(cheapestPlan(offer([snapmint]))?.plan.months).toBe(6)
    expect(cheapestPlan({ ...offer([snapmint]), cheapest: 'cashfree' })).toBeNull()
  })

  it('says "No extra cost" only for real terms that add nothing', () => {
    expect(showsNoExtraCost(offer([snapmintNoCost]))).toBe(true)
    // The cheapest Snapmint plan (6 months) adds ₹106.
    expect(showsNoExtraCost(offer([snapmint]))).toBe(false)
    // An estimate never claims it, even when its figures look free.
    const guessed = provider('snapmint', [plan(3, 90_000, { noCost: true })], true)
    expect(showsNoExtraCost(offer([guessed]))).toBe(false)
    expect(showsNoExtraCost(offer([razorpay]))).toBe(false)
  })

  it('splits by provider: Card EMI (Razorpay, Cashfree) first, then Cardless (Snapmint)', () => {
    expect(emiTabs(offer([snapmint, razorpay])).map((t) => t.id)).toEqual(['card', 'cardless'])
    expect(emiTabs(offer([snapmint])).map((t) => t.id)).toEqual(['cardless'])
    expect(emiTabs(offer([snapmint, razorpay]))[1]?.providers.map((p) => p.id)).toEqual([
      'snapmint',
    ])
    const cashfree = provider('cashfree', [plan(3, 90_000)], true)
    const card = emiTabs(offer([razorpay, cashfree]))
    expect(card.map((t) => t.id)).toEqual(['card'])
    expect(card[0]?.providers.map((p) => p.id)).toEqual(['razorpay', 'cashfree'])
    expect(firstTab(offer([snapmint, razorpay], 'razorpay'))).toBe('card')
    expect(firstTab(offer([snapmint, razorpay], 'snapmint'))).toBe('cardless')
  })

  it('maps each provider to the way to pay checkout preselects', () => {
    expect(emiPayChoice('snapmint')).toBe('snapmint')
    expect(emiPayChoice('razorpay')).toBe('razorpay_emi')
    expect(emiPayChoice('cashfree')).toBe('cashfree_emi')
    expect(emiCheckoutHref('razorpay_emi')).toBe('/checkout/start?pay=razorpay_emi')
    expect(EMI_PAY_CHOICES).toEqual(['snapmint', 'razorpay_emi', 'cashfree_emi'])
  })

  it('splits Razorpay banks into credit and debit card EMI and names them', () => {
    const bank = (code: string, debit: boolean) => ({
      code,
      debit,
      monthlyPaise: 90_000,
      plans: [plan(3, 90_000, { ratePct: 15, noCost: false, extraPaise: 3_400 })],
    })
    const withBanks = {
      ...razorpay,
      banks: [bank('HDFC', false), bank('HDFC_DC', true), bank('XYZB', false)],
    }
    const groups = bankGroups(withBanks)
    expect(groups.credit.map((b) => b.code)).toEqual(['HDFC', 'XYZB'])
    expect(groups.debit.map((b) => b.code)).toEqual(['HDFC_DC'])
    expect(bankName('HDFC_DC')).toBe('HDFC Bank')
    expect(bankName('onecard')).toBe('OneCard')
    expect(bankName('XYZB')).toBe('XYZB')
    expect(bankGroups(razorpay)).toEqual({ credit: [], debit: [] })
  })

  it('shows interest only for plans with a bank rate', () => {
    expect(planInterestPaise(plan(3, 1, { ratePct: 15, noCost: false, extraPaise: 3_400 }))).toBe(
      3_400,
    )
    expect(planInterestPaise(plan(3, 1, { ratePct: 0, noCost: true }))).toBe(0)
    expect(planInterestPaise(plan(3, 1))).toBeNull()
  })

  it('marks the card with each provider, UPI after Snapmint', () => {
    expect(emiMarks(offer([razorpay, snapmint]))).toEqual(['razorpay', 'snapmint', 'upi'])
    expect(emiMarks(offer([razorpay]))).toEqual(['razorpay'])
  })
})
