/** SOURCE OF TRUTH: the Pay-press decision shadow compare (Rust checkout step 11) — WHAT: what TS
 * decided for one Pay press (placed an order or a draft, replayed the cart's order, or refused, with
 * the money and the refusal's reason) against Rust's read-only decision
 * (`POST /rs/actions/checkout/place-decision`, apps/storefront-rs/src/actions/checkout/
 * place_decision.rs), as log rows / WHY: placing orders moves to Rust only after the two agree on
 * real Pay presses, refusals included; rows carry money figures, codes and ways to pay only, never
 * a name, phone, email, address or note (owner rule). The gateway start (what TS asked the gateway
 * when it started the payment) is compared as masked views (gateway-start-view.ts). No Next
 * imports, so it is unit tested.
 */
import {
  CheckoutRuleViolation,
  CommerceError,
  DiscountCodeRefused,
  DuplicateCheckout,
  TotalWentUp,
} from '@commerce/core'
import { compareViews, type View } from './gateway-start-view'

/** Why a refusal's message reads as it does: the code, the rule / kind / reason, the amount. */
export type Refusal = { code: string; sub: string | null; amountPaise: number | null }

export type Money = {
  subtotalPaise: number
  discountPaise: number
  shippingPaise: number
  adjustmentPaise: number
  taxPaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  totalPaise: number
}

/** Rust's decision (place_decision.rs). */
export type RsDecision =
  | {
      outcome: 'order' | 'draft'
      money: Money
      paymentMethod: string
      draft: { holdMinutes: number; reuse: boolean } | null
      gateway: {
        provider: string | null
        amountPaise: number
        offline: boolean
        /** What the start would send: the core request and the gateway's call, as views. */
        start?: View | null
        params?: View | null
      } | null
    }
  | { outcome: 'refused'; refusal: Refusal }
  | { outcome: 'replay'; orderId: string; draft: boolean; startsGateway: boolean }

/** What TS did, in the same shape (read back from the rows it wrote for a placed order). */
export type TsDecision =
  | {
      outcome: 'order' | 'draft'
      money: Money
      paymentMethod: string
      /** An open checkout draft written again (`resumedDraft`). */
      reuse: boolean
      gateway: {
        provider: string
        amountPaise: number
        /** What TS's start sent, as views; unset when it could not be read back. */
        start?: View | null
        params?: View | null
      } | null
    }
  | { outcome: 'refused'; refusal: Refusal }
  | { outcome: 'replay'; orderId: string }
  /** An error that is not a refusal (a bug, the database): nothing to compare. */
  | { outcome: 'error' }

/** Rust's answer: its decision, or why it handed back. */
export type DecisionAsk = { decision: RsDecision | null; fallback: string | null }

const MONEY_KEYS = [
  'subtotalPaise',
  'discountPaise',
  'shippingPaise',
  'adjustmentPaise',
  'taxPaise',
  'cgstPaise',
  'sgstPaise',
  'igstPaise',
  'totalPaise',
] as const satisfies readonly (keyof Money)[]

/**
 * A refusal `placeOrder` threw, as Rust names it (`refusal_of`). Null for an error that is not
 * a refusal. `DiscountCodeRefused.code` is the typed code, so it is matched by class first.
 */
export function tsRefusalOf(err: unknown): Refusal | null {
  if (err instanceof DiscountCodeRefused) {
    return { code: 'DISCOUNT_CODE_REFUSED', sub: err.reason, amountPaise: null }
  }
  if (err instanceof CheckoutRuleViolation) {
    const sub =
      err.rule === 'contact'
        ? `contact:${[...new Set(Object.keys(err.fields))].sort().join(',')}`
        : err.rule
    return { code: err.code, sub, amountPaise: err.amountPaise }
  }
  if (err instanceof DuplicateCheckout) return { code: err.code, sub: err.kind, amountPaise: null }
  if (err instanceof TotalWentUp) {
    const amount = err.rose === 'payNow' ? err.now.payNowPaise : err.now.totalPaise
    return { code: err.code, sub: err.rose, amountPaise: amount }
  }
  if (err instanceof CommerceError) return { code: err.code, sub: null, amountPaise: null }
  return null
}

export type DecisionDiff = { field: string; ts: string; rs: string }

const num = (v: unknown): string =>
  v === null || v === undefined ? 'null' : Number.isFinite(Number(v)) ? String(Number(v)) : '?'
const refusalKey = (r: Refusal): string =>
  `${r.code}|${r.sub ?? '-'}|${r.amountPaise === null || r.amountPaise === undefined ? '-' : num(r.amountPaise)}`

/**
 * Every field where the two disagree, or `raced` when TS replayed a cart Rust still saw open (the
 * first press had not committed when Rust's snapshot began: nothing to compare). Values are
 * outcomes, codes, figures in paise and the way to pay only.
 */
export function compareDecision(ts: TsDecision, rs: RsDecision): DecisionDiff[] | 'raced' {
  if (ts.outcome === 'error') return []
  if (ts.outcome === 'replay' && (rs.outcome === 'order' || rs.outcome === 'draft')) return 'raced'
  if (ts.outcome !== rs.outcome) {
    const rsWhy = rs.outcome === 'refused' ? ` ${rs.refusal.code}` : ''
    const tsWhy = ts.outcome === 'refused' ? ` ${ts.refusal.code}` : ''
    return [{ field: 'outcome', ts: `${ts.outcome}${tsWhy}`, rs: `${rs.outcome}${rsWhy}` }]
  }
  const diffs: DecisionDiff[] = []
  const check = (field: string, a: string, b: string) => {
    if (a !== b) diffs.push({ field, ts: a, rs: b })
  }
  if (ts.outcome === 'refused' && rs.outcome === 'refused') {
    check('refusal', refusalKey(ts.refusal), refusalKey(rs.refusal))
  } else if (ts.outcome === 'replay' && rs.outcome === 'replay') {
    check('replay.order', 'same', ts.orderId === rs.orderId ? 'same' : 'another')
  } else if (
    (ts.outcome === 'order' || ts.outcome === 'draft') &&
    (rs.outcome === 'order' || rs.outcome === 'draft')
  ) {
    for (const k of MONEY_KEYS) check(`money.${k}`, num(ts.money[k]), num(rs.money?.[k]))
    check('paymentMethod', ts.paymentMethod, rs.paymentMethod)
    check('draft.reuse', String(ts.reuse), String(rs.draft?.reuse === true))
    check('gateway.provider', ts.gateway?.provider ?? 'none', rs.gateway?.provider ?? 'none')
    check('gateway.amountPaise', num(ts.gateway?.amountPaise), num(rs.gateway?.amountPaise))
    // The gateway start, leaf by leaf, when both sides have it and agree on the gateway (another
    // gateway's call is already the provider row above).
    if (
      ts.gateway?.start &&
      rs.gateway?.start &&
      ts.gateway.provider === (rs.gateway.provider ?? 'none')
    ) {
      diffs.push(...compareViews('start', ts.gateway.start, rs.gateway.start))
      diffs.push(...compareViews('params', ts.gateway.params ?? null, rs.gateway.params ?? null))
    }
  }
  return diffs
}

/** The log rows for one Pay press: a tally (`place-order`), then one per differing field. */
export function decisionRows(ask: DecisionAsk, ts: TsDecision): [string, string][] {
  if (ts.outcome === 'error') return [['place-order', 'ts-error']]
  if (!ask.decision) return [['place-order', ask.fallback ?? 'no decision']]
  const diffs = compareDecision(ts, ask.decision)
  if (diffs === 'raced') return [['place-order', 'raced']]
  if (diffs.length === 0) return [['place-order', `same:${ts.outcome}`]]
  return [
    ['place-order', `differs:${ts.outcome}`],
    ...diffs.map((d): [string, string] => [`place-order:${d.field}`, `ts=${d.ts} rs=${d.rs}`]),
  ]
}

/** The order row's money as `placeOrder` wrote it (`tax_breakdown` holds the GST split). */
export function moneyOfRow(o: {
  subtotalPaise: number
  discountPaise: number
  shippingPaise: number
  paymentAdjustmentPaise: number
  taxPaise: number
  taxBreakdown: unknown
  totalPaise: number
}): Money {
  const tax = (o.taxBreakdown ?? {}) as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' ? v : 0)
  return {
    subtotalPaise: o.subtotalPaise,
    discountPaise: o.discountPaise,
    shippingPaise: o.shippingPaise,
    adjustmentPaise: o.paymentAdjustmentPaise,
    taxPaise: o.taxPaise,
    cgstPaise: n(tax.cgstPaise),
    sgstPaise: n(tax.sgstPaise),
    igstPaise: n(tax.igstPaise),
    totalPaise: o.totalPaise,
  }
}
