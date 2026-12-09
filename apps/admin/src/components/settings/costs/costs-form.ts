/**
 * Settings › Costs for profit, the form: rates as typed text, the gateway cards to show, and
 * turning the text back into what `profitCosts.save` takes. Pure, so costs-settings.tsx stays
 * a page.
 */

import {
  FEE_TABLE_GATEWAYS,
  type FeeRate,
  feeTableOf,
  type GatewayRateId,
  METHOD_RATE_GATEWAYS,
  type ProfitCostSettings,
} from '@commerce/core/profit'
import { parseRupees } from '@commerce/money'
import type { api } from '@/lib/api-client'
import type { FeeRateText } from './fee-rate-row'

export type View = Awaited<ReturnType<typeof api.profitCosts.get>>
export type RealFee = View['realFees'][number]

export type Form = {
  /** Each gateway card's own rates by how the customer paid (`gatewayMethodFees`). */
  tables: Record<string, Record<string, FeeRateText>>
  /** Each gateway's "Any other way to pay" rate (`gatewayFees`). */
  gateways: Record<string, FeeRateText>
  cod: FeeRateText
  delivery: string
  /** Message charge per shipment, in rupees. */
  messages: string
}

/** One gateway's card: its method rows (FEE_TABLE_GATEWAYS) and the gateway ids it prices flat. */
export type FeeCard = {
  /** The card's table id, or the gateway id when it has no table (Decentro, PayU…). */
  id: string
  /** Any gateway on the card is switched on. */
  on: boolean
  rateIds: readonly GatewayRateId[]
  /** Gateway ids whose "Any other way to pay" rate sits at the card's foot. */
  flatIds: string[]
}

export const BLANK: FeeRateText = { percent: '', fixed: '' }
/** The most a message charge per shipment can be: ₹1,000 (ProfitCostSettingsSchema). */
export const MAX_MESSAGE_PAISE = 1_000_00

type RateTable = Partial<Record<GatewayRateId, FeeRate>>

export const toText = (rate: FeeRate | null | undefined): FeeRateText => ({
  percent: rate ? String(rate.percentBps / 100) : '',
  fixed: rate && rate.fixedPaise > 0 ? String(rate.fixedPaise / 100) : '',
})

/** Typed text as a rate; null when blank (no rate), undefined when it is not a valid rate. */
export function toRate(text: FeeRateText): FeeRate | null | undefined {
  if (!text.percent.trim() && !text.fixed.trim()) return null
  const percent = text.percent.trim() ? Number(text.percent) : 0
  const fixed = text.fixed.trim() ? parseRupees(text.fixed) : 0
  if (!Number.isFinite(percent) || percent < 0 || percent > 100 || fixed === null) return undefined
  return { percentBps: Math.round(percent * 100), fixedPaise: fixed }
}

export const filled = (text: FeeRateText | undefined) =>
  Boolean(text && (text.percent.trim() || text.fixed.trim()))

/** A fixed rupee amount above zero is typed. */
export const hasFixed = (text: FeeRateText | undefined) =>
  Boolean(text?.fixed.trim() && (parseRupees(text.fixed) ?? 0) > 0)

/** A rate as the row shows it: "2%", "₹30" or "2% + ₹30"; null when blank. */
export function rateLine(text: FeeRateText, money: (paise: number) => string): string | null {
  const fixed = text.fixed.trim() ? parseRupees(text.fixed) : null
  const parts = [
    text.percent.trim() ? `${text.percent.trim()}%` : null,
    fixed ? money(fixed) : null,
  ]
  const line = parts.filter(Boolean).join(' + ')
  return line || null
}

export const tableText = (gateway: string, fees: RateTable) =>
  Object.fromEntries((FEE_TABLE_GATEWAYS[gateway] ?? []).map((id) => [id, toText(fees[id])]))

/**
 * A gateway's card as saved; a Razorpay or Cashfree card never saved starts from the older
 * shared table (`methodFees`), which profit still falls back to, so nothing looks lost.
 */
const savedTable = (view: View, gateway: string): RateTable =>
  view.costs.gatewayMethodFees[gateway] ??
  (METHOD_RATE_GATEWAYS.has(gateway) ? view.costs.methodFees : {})

/**
 * The cards, switched-on gateways first: Razorpay UPI QR shares Razorpay's card; Snapmint's one
 * `all` row covers every payment, so its flat row shows only while one is saved.
 */
export function feeCards(view: View): FeeCard[] {
  const cards = new Map<string, FeeCard>()
  const all = [
    ...view.gateways.map((id) => ({ id, on: true })),
    ...view.otherGateways.map((id) => ({ id, on: false })),
  ]
  for (const g of all) {
    const cardId = feeTableOf(g.id) ?? g.id
    const card = cards.get(cardId) ?? {
      id: cardId,
      on: false,
      rateIds: FEE_TABLE_GATEWAYS[cardId] ?? [],
      flatIds: [],
    }
    card.on ||= g.on
    const coveredByAll = card.rateIds.includes('all') && !view.costs.gatewayFees[g.id]
    if (!coveredByAll) card.flatIds.push(g.id)
    cards.set(cardId, card)
  }
  return [...cards.values()].sort((a, b) => Number(b.on) - Number(a.on))
}

export const formOf = (view: View): Form => {
  const cards = feeCards(view)
  return {
    tables: Object.fromEntries(
      cards
        .filter((c) => c.rateIds.length > 0)
        .map((c) => [c.id, tableText(c.id, savedTable(view, c.id))]),
    ),
    gateways: Object.fromEntries(
      cards.flatMap((c) => c.flatIds).map((id) => [id, toText(view.costs.gatewayFees[id])]),
    ),
    cod: toText(view.costs.codFee),
    delivery: String(view.costs.defaultDeliveryPaise / 100),
    messages: String(view.costs.messagePerShipmentPaise / 100),
  }
}

/** The real average for one card row, or undefined when no payment carried a real fee. */
export const realFeeOf = (view: View, gateway: string, rateId: string): RealFee | undefined =>
  view.realFees.find((r) => r.gateway === gateway && r.rateId === rateId)

type Saved =
  | {
      ok: true
      gatewayMethodFees: ProfitCostSettings['gatewayMethodFees']
      gatewayFees: ProfitCostSettings['gatewayFees']
    }
  | { ok: false; where: { gateway: string; rateId?: string } }

/**
 * The gateway rates to save. A card's table is written when its gateway is on, it was saved
 * before, or it was edited, so opening "Show other gateways" never writes a table by itself.
 */
export function savedFees(view: View, form: Form): Saved {
  const initial = formOf(view)
  const gatewayMethodFees: ProfitCostSettings['gatewayMethodFees'] = {
    ...view.costs.gatewayMethodFees,
  }
  for (const [gateway, rows] of Object.entries(form.tables)) {
    const write =
      view.feeTables.includes(gateway) ||
      gateway in view.costs.gatewayMethodFees ||
      JSON.stringify(rows) !== JSON.stringify(initial.tables[gateway])
    if (!write) continue
    const table: RateTable = {}
    for (const id of FEE_TABLE_GATEWAYS[gateway] ?? []) {
      const rate = toRate(rows[id] ?? BLANK)
      if (rate === undefined) return { ok: false, where: { gateway, rateId: id } }
      if (rate) table[id] = rate
    }
    gatewayMethodFees[gateway] = table
  }
  const gatewayFees: ProfitCostSettings['gatewayFees'] = { ...view.costs.gatewayFees }
  for (const [id, text] of Object.entries(form.gateways)) {
    const rate = toRate(text)
    if (rate === undefined) return { ok: false, where: { gateway: id } }
    if (rate) gatewayFees[id] = rate
    else delete gatewayFees[id]
  }
  return { ok: true, gatewayMethodFees, gatewayFees }
}

/** Every rate on the switched-on gateways' cards, typed or blank, for the "n of m set" line. */
export const switchedOnRates = (cards: FeeCard[], form: Form) =>
  cards
    .filter((c) => c.on)
    .flatMap((c) => [
      ...c.rateIds.map((id) => form.tables[c.id]?.[id]),
      ...c.flatIds.map((id) => form.gateways[id]),
    ])

/** A fixed fee above zero is saved on this card, so its fixed column shows from the start. */
export function savedFixedOf(view: View, card: FeeCard): boolean {
  const saved = formOf(view)
  return (
    Object.values(saved.tables[card.id] ?? {}).some(hasFixed) ||
    card.flatIds.some((id) => hasFixed(saved.gateways[id]))
  )
}
