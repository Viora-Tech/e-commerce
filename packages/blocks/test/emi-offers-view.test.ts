import { describe, expect, it } from 'vitest'
import { bankLogo } from '../src/app-blocks/emi-logos'
import type {
  EmiOffersContext,
  EmiPlan,
  EmiProviderOffer,
} from '../src/app-blocks/emi-offers-types'
import {
  bankName,
  cheapestPlan,
  EMI_PAY_CHOICES,
  emiBuyBlock,
  emiBuyChoice,
  emiCheckoutHref,
  formatRupees,
  planInterestPaise,
  planTotalPaise,
  wholeRupeesPaise,
} from '../src/app-blocks/emi-offers-view'
import {
  cardBankTiles,
  compareBanks,
  defaultMonths,
  defaultPick,
  emiCards,
  emiTabs,
  gatewaysFine,
  noCostMonthsIn,
  pickedPlan,
  rowGateway,
  rowLogo,
  rowSubline,
  shownInterestPaise,
  tabFor,
} from '../src/app-blocks/emi-sheet-view'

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

  it('puts EMI on UPI first, then Credit card EMI and Debit card EMI', () => {
    expect(emiTabs(offer([snapmint, razorpay])).map((t) => t.id)).toEqual(['cardless', 'credit'])
    expect(emiTabs(offer([snapmint])).map((t) => t.id)).toEqual(['cardless'])
    const cashfree = provider('cashfree', [plan(3, 90_000)], true)
    const card = emiTabs(offer([razorpay, cashfree]))
    expect(card.map((t) => t.id)).toEqual(['credit'])
    expect(card[0]?.rows.map((r) => r.key)).toEqual(['razorpay', 'cashfree'])
    expect(tabFor(offer([snapmint, razorpay], 'razorpay'), 'cheapest')).toBe('credit')
    expect(tabFor(offer([snapmint, razorpay], 'snapmint'), 'cheapest')).toBe('cardless')
    expect(tabFor(offer([snapmint, razorpay]), 'cardless')).toBe('cardless')
    expect(tabFor(offer([snapmint]), 'card')).toBe('cardless')
  })

  it('maps each provider to the way to pay checkout preselects', () => {
    expect(emiBuyChoice('snapmint', ['snapmint'])).toBe('snapmint')
    expect(emiBuyChoice('razorpay', ['razorpay'])).toBe('razorpay_emi')
    expect(emiBuyChoice('cashfree', ['cashfree'])).toBe('cashfree_emi')
    expect(emiCheckoutHref('razorpay_emi')).toBe('/checkout/start?pay=razorpay_emi')
    expect(EMI_PAY_CHOICES).toEqual(['snapmint', 'velocity', 'razorpay_emi', 'cashfree_emi'])
  })

  it('puts Razorpay banks in the credit and debit tabs, one row per bank, and names them', () => {
    const bank = (code: string, debit: boolean) => ({
      code,
      debit,
      monthlyPaise: 90_000,
      plans: [plan(3, 90_000, { ratePct: 15, noCost: false, extraPaise: 3_400 })],
    })
    const withBanks = {
      ...razorpay,
      estimate: false,
      banks: [bank('HDFC', false), bank('HDFC_DC', true), bank('XYZB', false)],
    }
    const tabs = emiTabs(offer([withBanks, snapmint]))
    expect(tabs.map((t) => t.id)).toEqual(['cardless', 'credit', 'debit'])
    expect(tabs[1]?.rows.map((r) => r.bank?.code)).toEqual(['HDFC', 'XYZB'])
    expect(tabs[2]?.rows.map((r) => r.bank?.code)).toEqual(['HDFC_DC'])
    expect(bankName('HDFC_DC')).toBe('HDFC Bank')
    expect(bankName('onecard')).toBe('OneCard')
    expect(bankName('XYZB')).toBe('XYZB')
    // Logos: the square mark, the wordmark, or none (a name tile).
    expect(bankLogo('HDFC_DC')).toEqual({ src: '/emi-logos/marks/HDFC.png', wide: false })
    expect(bankLogo('PUNB')).toEqual({ src: '/emi-logos/banks/PUNB.svg', wide: true })
    expect(bankLogo('XYZB')).toBeNull()
    expect(rowLogo(tabs[0]!.rows[0]!)?.src).toBe('/emi-logos/snapmint-mark.png')
    // Each row names the gateway its plans come from, and its rate or No cost under the name.
    expect(rowGateway(tabs[1]!.rows[0]!)).toEqual({
      name: 'Razorpay',
      logo: '/emi-logos/razorpay-mark.svg',
    })
    expect(rowGateway(tabs[0]!.rows[0]!).name).toBe('Snapmint')
    expect(rowSubline(tabs[1]!.rows[0]!)).toBe('from ₹900/month · 15% a year')
    expect(gatewaysFine(offer([withBanks, snapmint]))).toContain(
      'Plans come from your connected gateways: Razorpay and Snapmint.',
    )
    expect(gatewaysFine(offer([snapmint]))).toBe(
      'Plans come from Snapmint. Your bank or lender sets the final plan at payment.',
    )
  })

  it('shows four bank tiles, well-known banks first, and how many more', () => {
    const bank = (code: string) => ({ code, debit: false, monthlyPaise: 1, plans: [plan(3, 1)] })
    const codes = ['KKBK', 'HDFC', 'PUNB', 'UTIB', 'XYZB', 'HDFC_DC', 'CITI']
    const withBanks = { ...razorpay, banks: codes.map(bank) }
    // Unknown bank list: the four well-known tiles and no chip.
    expect(cardBankTiles(offer([razorpay]))).toEqual({
      codes: ['HDFC', 'ICIC', 'SBIN', 'UTIB'],
      more: null,
    })
    // HDFC and its debit card count once: 6 banks, 4 shown.
    expect(cardBankTiles(offer([withBanks]))).toEqual({
      codes: ['HDFC', 'UTIB', 'KKBK', 'CITI'],
      more: 2,
    })
  })

  it('lists banks most-held first, the rest by name, American Express last', () => {
    const bank = (code: string) => ({
      code,
      debit: code.endsWith('_DC'),
      monthlyPaise: 1,
      plans: [plan(3, 1)],
    })
    // Razorpay's own order: by code, so American Express came first.
    const codes = ['AMEX', 'BARB', 'FDRL', 'HDFC', 'HDFC_DC', 'HSBC', 'ICIC', 'KKBK', 'SBIN']
    const withBanks = { ...razorpay, estimate: false, banks: codes.map(bank) }
    const tabs = emiTabs(offer([withBanks]))
    expect(tabs[0]?.rows.map((r) => r.bank?.code)).toEqual([
      'HDFC',
      'ICIC',
      'SBIN',
      'KKBK',
      'BARB',
      'FDRL',
      'HSBC',
      'AMEX',
    ])
    expect(tabs[1]?.rows.map((r) => r.bank?.code)).toEqual(['HDFC_DC'])
    // The sheet opens on the first bank, now HDFC.
    expect(defaultPick(tabs[0])?.key).toBe('razorpay:HDFC')
    expect(['UTIB', 'AMEX', 'HDFC'].sort(compareBanks)).toEqual(['HDFC', 'UTIB', 'AMEX'])
    // The card's tiles follow the same order: American Express (now a square mark) comes last.
    expect(cardBankTiles(offer([withBanks]))).toEqual({
      codes: ['HDFC', 'ICIC', 'SBIN', 'KKBK'],
      more: 4,
    })
    expect(bankLogo('AMEX')).toEqual({ src: '/emi-logos/marks/AMEX.svg', wide: false })
  })

  it('names the cards: No Cost EMI only when a card plan costs nothing', () => {
    const free = provider('razorpay', [plan(3, 90_000, { noCost: true }), plan(6, 46_000)])
    expect(emiCards(offer([free, snapmint]))).toEqual({
      // The cheapest plan is not the free one, so the banner may not say "0%".
      card: {
        monthlyPaise: 46_000,
        months: 6,
        downPaymentPaise: null,
        zeroCost: false,
        noCost: true,
      },
      cardless: { monthlyPaise: 35_500, months: 6, downPaymentPaise: 67_500, zeroCost: false },
      parts: null,
    })
    const allFree = provider('razorpay', [plan(6, 46_000, { noCost: true })])
    expect(emiCards(offer([allFree])).card?.zeroCost).toBe(true)
    expect(emiCards(offer([razorpay])).card?.noCost).toBe(false)
    expect(emiCards(offer([snapmint])).card).toBeNull()
  })

  it('picks the longest No Cost EMI plan first, else the shortest, and follows the pick', () => {
    const free = provider('razorpay', [
      plan(3, 90_000, { noCost: true }),
      plan(6, 45_000, { noCost: true }),
      plan(9, 31_000, { noCost: false, ratePct: 15, extraPaise: 9_000 }),
    ])
    const [credit] = emiTabs(offer([free]))
    expect(defaultMonths(credit!.rows[0]!)).toBe(6)
    expect(defaultMonths(emiTabs(offer([razorpay]))[0]!.rows[0]!)).toBe(3)
    expect(defaultPick(credit)).toEqual({ key: 'razorpay', months: 6 })
    expect(pickedPlan(credit, { key: 'razorpay', months: 9 })?.plan.monthlyPaise).toBe(31_000)
    expect(pickedPlan(credit, { key: 'snapmint', months: 3 })).toBeNull()
    expect(noCostMonthsIn(credit)).toEqual([3, 6])
    // Snapmint starts on the plan the banner names: its lowest monthly amount.
    const sections = emiTabs(offer([snapmint, free]))
    expect(defaultPick(sections[0])).toEqual({ key: 'snapmint', months: 6 })
    // One pick across every section of the EMI plans tab.
    expect(pickedPlan(sections, { key: 'razorpay', months: 3 })?.plan.monthlyPaise).toBe(90_000)
  })

  it('shows interest as ₹0 for No Cost EMI, the extra otherwise, nothing for an estimate', () => {
    expect(shownInterestPaise(plan(3, 1, { noCost: true, ratePct: 15 }), false)).toBe(0)
    expect(shownInterestPaise(plan(3, 1, { ratePct: 15, extraPaise: 3_400 }), false)).toBe(3_400)
    expect(shownInterestPaise(plan(6, 1, { noCost: false, extraPaise: 10_600 }), false)).toBe(
      10_600,
    )
    expect(shownInterestPaise(plan(12, 1), true)).toBeNull()
    expect(shownInterestPaise(plan(3, 1, { noCost: true }), true)).toBe(0)
  })

  it('shows interest only for plans with a bank rate', () => {
    expect(planInterestPaise(plan(3, 1, { ratePct: 15, noCost: false, extraPaise: 3_400 }))).toBe(
      3_400,
    )
    expect(planInterestPaise(plan(3, 1, { ratePct: 0, noCost: true }))).toBe(0)
    expect(planInterestPaise(plan(3, 1))).toBeNull()
  })
})

describe('Buy with EMI', () => {
  it('asks checkout for the picked plan, else Snapmint alone, else Razorpay card EMI', () => {
    expect(emiBuyChoice('snapmint', ['snapmint', 'razorpay'])).toBe('snapmint')
    expect(emiBuyChoice('razorpay', ['snapmint', 'razorpay'])).toBe('razorpay_emi')
    expect(emiBuyChoice(null, ['snapmint'])).toBe('snapmint')
    expect(emiBuyChoice(null, ['snapmint', 'razorpay'])).toBe('razorpay_emi')
    expect(emiBuyChoice(null, ['snapmint', 'cashfree'])).toBe('cashfree_emi')
    expect(emiBuyChoice(null, [])).toBeNull()
  })

  it('is off for the same reasons as Buy it now; a pre-order still buys', () => {
    const base = { launching: false, pricePaise: 100_00, purchasable: true }
    expect(emiBuyBlock(base)).toBeNull()
    expect(emiBuyBlock({ ...base, notSoldHere: true })).toBe('notSoldHere')
    expect(emiBuyBlock({ ...base, launching: true })).toBe('launching')
    expect(emiBuyBlock({ ...base, pricePaise: null })).toBe('priceComingSoon')
    expect(emiBuyBlock({ ...base, purchasable: false })).toBe('soldOut')
  })
})
