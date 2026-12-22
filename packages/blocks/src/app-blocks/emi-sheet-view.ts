import { emiOffersContent as copy } from '../data/emi-offers'
import { bankLogo, FEATURED_BANKS, LAST_BANKS, POPULAR_BANKS, PROVIDER_LOGOS } from './emi-logos'
import type { EmiBankOffer, EmiOffersContext, EmiPlan, EmiProviderOffer } from './emi-offers-types'
import { bankName, formatRupees } from './emi-offers-view'

/*
 * What the EMI banner under the price and its sheet show, worked out from the offer: the
 * banner's amounts, the EMI plans tab's sections (EMI on UPI, Credit card EMI, Debit card EMI;
 * Figma "EMI look v2", 9 Dec 2026), each section's rows (a Razorpay bank, or a provider with its
 * own plans, each with the gateway it comes from), the plan picked first and the picked plan's
 * summary. Pure, so it is tested on its own (`test/emi-offers-view.test.ts`).
 */

/** A section of the EMI plans tab. `cardless` is EMI on UPI (Snapmint), `parts` Velocity's plan. */
export type EmiTabId = 'cardless' | 'parts' | 'credit' | 'debit'

/** The sheet's two tabs: EMI plans and Offers (EMI & offers, 9 Dec 2026). */
export type EmiSheetTabId = 'plans' | 'offers'

/** One row in a section: a Razorpay bank with its tenures, or a provider with its own plans. */
export type EmiRow = {
  key: string
  provider: EmiProviderOffer
  /** The Razorpay bank; null for a provider row (Snapmint, Cashfree, Razorpay as an estimate). */
  bank: EmiBankOffer | null
  plans: EmiPlan[]
  /** The lowest monthly amount among `plans`. */
  monthlyPaise: number
}

export type EmiTab = { id: EmiTabId; rows: EmiRow[] }

/** The plan a shopper picked: the row and the tenure. */
export type EmiPick = { key: string; months: number }

/**
 * EMI on UPI leads whenever Snapmint is on, even when card EMI is cheaper (owner, 9 Dec 2026).
 * Velocity's Pay in parts, also without a card, comes next (22 Dec 2026).
 */
const TAB_ORDER: EmiTabId[] = ['cardless', 'parts', 'credit', 'debit']

/** A Razorpay bank code without the debit suffix (`HDFC_DC` is HDFC). */
const baseCode = (code: string): string => code.replace(/_DC$/i, '').toUpperCase()

function bankTier(code: string): number {
  const base = baseCode(code)
  const popular = (POPULAR_BANKS as readonly string[]).indexOf(base)
  if (popular >= 0) return popular
  return (LAST_BANKS as readonly string[]).includes(base) ? 1000 : 100
}

/**
 * Orders bank codes for the sheet and the card's tiles: HDFC, ICICI, SBI, Axis, Kotak, then the
 * other banks by name, American Express last. Razorpay lists them by code (American Express
 * first), which is not how shoppers look for their bank.
 */
export function compareBanks(a: string, b: string): number {
  return bankTier(a) - bankTier(b) || bankName(a).localeCompare(bankName(b), 'en')
}

function bankRow(provider: EmiProviderOffer, bank: EmiBankOffer): EmiRow {
  return {
    key: `${provider.id}:${bank.code}`,
    provider,
    bank,
    plans: bank.plans,
    monthlyPaise: bank.monthlyPaise,
  }
}

function providerRow(provider: EmiProviderOffer): EmiRow {
  return {
    key: provider.id,
    provider,
    bank: null,
    plans: provider.plans,
    monthlyPaise: provider.monthlyPaise,
  }
}

/** The rows a provider adds to a tab. */
function rowsIn(tab: EmiTabId, p: EmiProviderOffer): EmiRow[] {
  if (p.id === 'snapmint') return tab === 'cardless' ? [providerRow(p)] : []
  if (p.id === 'velocity') return tab === 'parts' ? [providerRow(p)] : []
  if (tab === 'cardless' || tab === 'parts') return []
  if (p.id === 'razorpay' && p.banks && p.banks.length > 0) {
    return p.banks
      .filter((b) => b.debit === (tab === 'debit'))
      .sort((a, b) => compareBanks(a.code, b.code))
      .map((b) => bankRow(p, b))
  }
  // Cashfree, and Razorpay without its bank list: card EMI with one list of plans.
  return tab === 'credit' ? [providerRow(p)] : []
}

/**
 * The EMI plans tab's sections with a row in them, in order: EMI on UPI (Snapmint), Pay in parts
 * (Velocity), Credit card EMI (Razorpay's credit banks, Cashfree), Debit card EMI (Razorpay's debit banks).
 */
export function emiTabs(offer: EmiOffersContext): EmiTab[] {
  return TAB_ORDER.map((id) => ({
    id,
    rows: offer.providers.flatMap((p) => rowsIn(id, p)),
  })).filter((t) => t.rows.length > 0)
}

/** What a banner or line opens the sheet on. */
export type EmiOpenKind = 'card' | 'cardless' | 'parts' | 'cheapest'

/**
 * The section the sheet scrolls to: card EMI opens on credit (else debit), EMI on UPI and Pay in
 * parts their own.
 */
export function tabFor(offer: EmiOffersContext, kind: EmiOpenKind): EmiTabId {
  const tabs = emiTabs(offer).map((t) => t.id)
  const cheapest: EmiTabId[] =
    offer.cheapest === 'snapmint'
      ? ['cardless']
      : offer.cheapest === 'velocity'
        ? ['parts']
        : ['credit', 'debit']
  const want: EmiTabId[] =
    kind === 'cardless'
      ? ['cardless']
      : kind === 'parts'
        ? ['parts']
        : kind === 'card'
          ? ['credit', 'debit']
          : cheapest
  return want.find((t) => tabs.includes(t)) ?? tabs[0] ?? 'credit'
}

/**
 * The tenure picked first in a row. Snapmint: its lowest monthly plan, the amount the banner
 * names. A bank: its longest No Cost EMI plan, else its shortest plan.
 */
export function defaultMonths(row: EmiRow): number {
  if (row.provider.id === 'snapmint' && row.plans.length > 0) {
    return row.plans.reduce((a, b) => (b.monthlyPaise < a.monthlyPaise ? b : a)).months
  }
  const free = row.plans.filter((p) => p.noCost === true)
  if (free.length > 0) return Math.max(...free.map((p) => p.months))
  return row.plans[0]?.months ?? 0
}

/** The pick a section opens with: its first row's default tenure. */
export function defaultPick(tab: EmiTab | undefined): EmiPick | null {
  const row = tab?.rows[0]
  return row ? { key: row.key, months: defaultMonths(row) } : null
}

/** The picked row and plan, or null when the pick is in none of the sections. */
export function pickedPlan(
  tabs: EmiTab | EmiTab[] | undefined,
  pick: EmiPick | null,
): { row: EmiRow; plan: EmiPlan } | null {
  const all = Array.isArray(tabs) ? tabs : tabs ? [tabs] : []
  const row = all.flatMap((t) => t.rows).find((r) => r.key === pick?.key)
  const plan = row?.plans.find((p) => p.months === pick?.months)
  return row && plan ? { row, plan } : null
}

/**
 * The interest a plan adds over its tenure as the sheet's table shows it: ₹0 for No Cost EMI,
 * the bank's (card EMI) or the lender's (Snapmint) extra; null when it is only an estimate.
 */
export function shownInterestPaise(plan: EmiPlan, estimate: boolean): number | null {
  if (estimate && plan.noCost !== true) return null
  if (plan.noCost === true) return 0
  if (plan.ratePct != null) return plan.extraPaise ?? 0
  return plan.extraPaise
}

/** "15", "15.5": a yearly rate as shoppers read it. */
function rateText(pct: number): string {
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(1)
}

/**
 * A row's line under its name: "from ₹2,083/month · No cost" (when that plan costs nothing),
 * "from ₹2,257/month · 15% a year" (the bank's lowest rate), or just the amount.
 */
export function rowSubline(row: EmiRow): string {
  const plan = row.plans[0]
  if (row.provider.id === 'velocity' && plan) {
    const parts = copy.rowParts(plan.months, formatRupees(plan.monthlyPaise))
    return plan.noCost === true ? `${parts} · ${copy.rowNoCost}` : parts
  }
  const from = copy.rowFrom(formatRupees(row.monthlyPaise))
  // "No cost" only when the amount named is itself a No Cost EMI plan.
  const lowest = row.plans.reduce<EmiPlan | null>(
    (a, b) => (a === null || b.monthlyPaise < a.monthlyPaise ? b : a),
    null,
  )
  if (lowest?.noCost === true) return `${from} · ${copy.rowNoCost}`
  const rates = row.plans.map((p) => p.ratePct).filter((r): r is number => r != null && r > 0)
  return rates.length > 0 ? `${from} · ${copy.rowRate(rateText(Math.min(...rates)))}` : from
}

/** The gateway a row's plans come from, for its "via Razorpay" chip. */
export function rowGateway(row: EmiRow): { name: string; logo: string } {
  return { name: copy.gateways[row.provider.id], logo: PROVIDER_LOGOS[row.provider.id] }
}

/** The fine print naming the store's gateways with a plan, in its order ("Razorpay and Snapmint"). */
export function gatewaysFine(offer: EmiOffersContext): string {
  const names = [...new Set(offer.providers.map((p) => copy.gateways[p.id]))]
  return copy.fineGateways(copy.joinNames(names), names.length > 1)
}

/** A row's name: the bank as shoppers know it, else the provider. */
export function rowName(row: EmiRow): string {
  return row.bank ? bankName(row.bank.code) : copy.providers[row.provider.id]
}

/** The row's logo: the bank's, else the provider's; null draws a name tile. */
export function rowLogo(row: EmiRow): { src: string; wide: boolean } | null {
  if (row.bank) return bankLogo(row.bank.code)
  return { src: PROVIDER_LOGOS[row.provider.id], wide: false }
}

/** The plan behind a lowest monthly amount: how long it runs and what it asks for. */
type EmiLeadPlan = {
  monthlyPaise: number
  /** Null when no listed plan has that amount. */
  months: number | null
  downPaymentPaise: number | null
  /** This very plan adds nothing to the price, so "0%" may be said of it. */
  zeroCost: boolean
}

/**
 * The banner's offers: card EMI, EMI on UPI (Snapmint) and Pay in parts (Velocity), each with its
 * lowest monthly amount (Velocity: each part, `months` the number of parts).
 */
export type EmiCards = {
  card: (EmiLeadPlan & { noCost: boolean }) | null
  cardless: EmiLeadPlan | null
  parts: EmiLeadPlan | null
}

/** The lowest monthly amount of these providers, with the plan it comes from. */
function leadPlan(providers: EmiProviderOffer[]): EmiLeadPlan {
  const monthlyPaise = Math.min(...providers.map((p) => p.monthlyPaise))
  const plan = providers
    .flatMap((p) => [...p.plans, ...(p.banks ?? []).flatMap((b) => b.plans)])
    .find((x) => x.monthlyPaise === monthlyPaise)
  return {
    monthlyPaise,
    months: plan?.months ?? null,
    downPaymentPaise: plan?.downPaymentPaise ?? null,
    zeroCost: plan?.noCost === true,
  }
}

export function emiCards(offer: EmiOffersContext): EmiCards {
  const card = offer.providers.filter((p) => p.id !== 'snapmint' && p.id !== 'velocity')
  const snapmint = offer.providers.find((p) => p.id === 'snapmint')
  const velocity = offer.providers.find((p) => p.id === 'velocity')
  return {
    card:
      card.length > 0
        ? {
            ...leadPlan(card),
            noCost: card.some((p) => p.plans.some((plan) => plan.noCost === true)),
          }
        : null,
    cardless: snapmint ? leadPlan([snapmint]) : null,
    parts: velocity ? leadPlan([velocity]) : null,
  }
}

/**
 * Which offer the banner leads with: EMI on UPI whenever Snapmint has a plan (owner, 9 Dec 2026,
 * even when card EMI is cheaper), else Velocity's Pay in parts (also no card needed, 22 Dec 2026),
 * else card EMI. The others stay in the sheet; card EMI also keeps its slim line under the banner.
 */
export function bannerLead(cards: EmiCards): 'cardless' | 'parts' | 'card' | null {
  if (cards.cardless) return 'cardless'
  if (cards.parts) return 'parts'
  return cards.card ? 'card' : null
}

/** Razorpay bank codes without the debit suffix, each once, in the sheet's order. */
function bankCodes(offer: EmiOffersContext): string[] | null {
  const banks = offer.providers.find((p) => p.id === 'razorpay')?.banks
  if (!banks) return null
  return [...new Set(banks.map((b) => baseCode(b.code)))].sort(compareBanks)
}

/**
 * The card EMI line's four bank tiles and its "+N banks" chip. The well-known banks first
 * (HDFC, ICICI, SBI, Axis) when the store has them; `more` is null when the bank list is unknown
 * (the chip hides), else how many banks are not shown.
 */
export function cardBankTiles(offer: EmiOffersContext): { codes: string[]; more: number | null } {
  const codes = bankCodes(offer)
  if (!codes) return { codes: [...FEATURED_BANKS], more: null }
  const marked = codes.filter((c) => bankLogo(c)?.wide === false)
  // `codes` is already in the sheet's order, so the featured banks the store has come first.
  const shown = [
    ...FEATURED_BANKS.filter((c) => codes.includes(c)),
    ...marked.filter((c) => !(FEATURED_BANKS as readonly string[]).includes(c)),
  ].slice(0, 4)
  const more = codes.length - shown.length
  return { codes: shown, more: more > 0 ? more : null }
}

/** How many rows a section shows before "Show N more banks". */
export const ROWS_SHOWN = 4

/** The No Cost EMI months in a tab, shortest first: the line over the bank list. */
export function noCostMonthsIn(tab: EmiTab | undefined): number[] {
  const months = new Set<number>()
  for (const row of tab?.rows ?? []) {
    for (const p of row.plans) if (p.noCost === true) months.add(p.months)
  }
  return [...months].sort((a, b) => a - b)
}
