import { describe, expect, it } from 'vitest'
import type {
  EmiOffersContext,
  EmiPlan,
  EmiProviderOffer,
} from '../src/app-blocks/emi-offers-types'
import { emiBuyChoice, offerLineText, tileEmiLine } from '../src/app-blocks/emi-offers-view'
import {
  bannerLead,
  defaultPick,
  emiCards,
  emiTabs,
  rowSubline,
  tabFor,
} from '../src/app-blocks/emi-sheet-view'

/*
 * Velocity's Pay in parts on the product page (22 Dec 2026): its own section in the sheet, the
 * banner's lead only when Snapmint has no plan, and never a "/month" line on tiles.
 */

const plan = (months: number, monthlyPaise: number, extra: Partial<EmiPlan> = {}): EmiPlan => ({
  months,
  monthlyPaise,
  downPaymentPaise: null,
  noCost: null,
  extraPaise: null,
  ...extra,
})

const provider = (id: EmiProviderOffer['id'], plans: EmiPlan[]): EmiProviderOffer => ({
  id,
  plans,
  estimate: false,
  monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
  razorpayKeyId: null,
})

const offer = (providers: EmiProviderOffer[], cheapest = providers[0]?.id): EmiOffersContext => ({
  amountPaise: 1_000_000,
  monthlyPaise: Math.min(...providers.map((p) => p.monthlyPaise)),
  cheapest: cheapest ?? 'razorpay',
  providers,
})

const velocity = provider('velocity', [plan(3, 333_400, { noCost: true })])
const snapmint = provider('snapmint', [plan(6, 125_400, { downPaymentPaise: 250_000 })])
const razorpay = provider('razorpay', [plan(3, 340_000), plan(12, 90_000)])

describe('Velocity in the EMI sheet', () => {
  it('gets its own Pay in parts section after EMI on UPI and before card EMI', () => {
    const tabs = emiTabs(offer([razorpay, snapmint, velocity]))
    expect(tabs.map((t) => t.id)).toEqual(['cardless', 'parts', 'credit'])
    expect(tabs[1]?.rows.map((r) => r.key)).toEqual(['velocity'])
  })

  it('opens on its section from its banner, and from the line when it is the only plan', () => {
    expect(tabFor(offer([velocity, razorpay], 'razorpay'), 'parts')).toBe('parts')
    expect(tabFor(offer([velocity], 'velocity'), 'cheapest')).toBe('parts')
    expect(defaultPick(emiTabs(offer([velocity]))[0])).toEqual({ key: 'velocity', months: 3 })
  })

  it('says "3 parts of ₹3,334 · No cost" only for a plan that adds nothing', () => {
    const [tab] = emiTabs(offer([velocity]))
    expect(rowSubline(tab?.rows[0] as NonNullable<typeof tab>['rows'][number])).toBe(
      '3 parts of ₹3,334 · No cost',
    )
    const withFee = provider('velocity', [plan(3, 333_400, { noCost: false })])
    const [feeTab] = emiTabs(offer([withFee]))
    expect(rowSubline(feeTab?.rows[0] as NonNullable<typeof feeTab>['rows'][number])).toBe(
      '3 parts of ₹3,334',
    )
  })

  it('buys with Velocity when its plan is picked; Snapmint first when only lenders are on', () => {
    expect(emiBuyChoice('velocity', ['razorpay', 'velocity'])).toBe('velocity')
    expect(emiBuyChoice(null, ['velocity'])).toBe('velocity')
    expect(emiBuyChoice(null, ['velocity', 'snapmint'])).toBe('snapmint')
    expect(emiBuyChoice(null, ['velocity', 'razorpay'])).toBe('razorpay_emi')
  })
})

describe('the banner and lines with Velocity', () => {
  it('leads with Snapmint when both lenders have a plan, else Velocity, else card EMI', () => {
    expect(bannerLead(emiCards(offer([razorpay, snapmint, velocity])))).toBe('cardless')
    expect(bannerLead(emiCards(offer([razorpay, velocity], 'razorpay')))).toBe('parts')
    expect(bannerLead(emiCards(offer([razorpay])))).toBe('card')
    expect(bannerLead(emiCards(offer([])))).toBeNull()
  })

  it('keeps Velocity out of card EMI and gives the banner its part amount and parts', () => {
    const cards = emiCards(offer([razorpay, velocity], 'razorpay'))
    expect(cards.card?.monthlyPaise).toBe(90_000)
    expect(cards.parts).toMatchObject({ monthlyPaise: 333_400, months: 3, zeroCost: true })
  })

  it('says pay in parts on the cart line and nothing on tiles when Velocity is the only plan', () => {
    const only = offer([velocity], 'velocity')
    expect(offerLineText(only, false)).toBe('or pay in 3 of ₹3,334 with Velocity')
    expect(tileEmiLine(only)).toBeNull()
    const mixed = offer([razorpay, velocity], 'razorpay')
    expect(offerLineText(mixed, false)).toBe('or ₹900/month with EMI')
    expect(tileEmiLine(mixed)).toEqual({ monthly: '₹900', estimate: false })
  })
})
