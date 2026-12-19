/** SOURCE OF TRUTH: exchange and warranty rules — WHAT: the two rule sets on `store.returns` (off by default), how long a warranty runs, which rule applies to a product, when the new item may be sent, the exchange fee, what a claim's problem and test result are called, and the steps and buttons each of the two kinds has / WHY: Settings, the admin pages and the shopper's forms must agree, and client code needs it without a database import (`@commerce/core/returns`) */
import { DEFAULT_TIME_ZONE, dayKey, dayStart, startOfDay } from '@commerce/dates'
import { z } from 'zod'
import { addMonths } from '../gift-cards/client'

/** When the shop sends the new item of an exchange. */
export const EXCHANGE_SEND_WHEN = ['arrives', 'picked_up', 'straight_away'] as const
export type ExchangeSendWhen = (typeof EXCHANGE_SEND_WHEN)[number]

/** Settings → Returns → Exchanges; the switch itself is `ReturnPolicy.exchanges`. */
export const ExchangeRulesSchema = z.object({
  /** Days after delivery a shopper can ask. */
  windowDays: z.number().int().min(1).max(90).default(7),
  /** Exchanges per order without a fee. */
  freePerOrder: z.number().int().min(0).max(20).default(1),
  /** The fee after that; 0 is always free. */
  feePaise: z.number().int().min(0).max(10_000_000).default(9900),
  sendWhen: z.enum(EXCHANGE_SEND_WHEN).default('arrives'),
  /** Days the new item is kept off sale once the exchange is approved. */
  holdDays: z.number().int().min(1).max(30).default(7),
})
export type ExchangeRules = z.infer<typeof ExchangeRulesSchema>

export const WARRANTY_UNITS = ['days', 'months', 'years'] as const
export type WarrantyUnit = (typeof WARRANTY_UNITS)[number]
export const WARRANTY_LENGTH_MAX = 3650

/** Settings → Returns → Warranty claims. */
export const WarrantyRulesSchema = z.object({
  enabled: z.boolean().default(false),
  /** The usual warranty, counted from delivery; a rule for a product or brand beats it. */
  length: z.number().int().min(1).max(WARRANTY_LENGTH_MAX).default(12),
  unit: z.enum(WARRANTY_UNITS).default('months'),
  askSerial: z.boolean().default(true),
  proof: z
    .object({
      photos: z.boolean().default(true),
      video: z.boolean().default(true),
      /** A photo of the invoice, on orders brought over from another shop platform. */
      invoice: z.boolean().default(false),
    })
    .prefault({}),
})
export type WarrantyRules = z.infer<typeof WarrantyRulesSchema>

/** How long an item is covered; null: no warranty. */
export type WarrantyTerm = { length: number; unit: WarrantyUnit } | null

/** Where the date a warranty counts from came from. */
export type WarrantyStart = 'delivered' | 'ordered'

/**
 * The last moment an item is covered: `term` after the day it started, to the end of that day in
 * the shop's time zone. A month later than 31 January is 28 (or 29) February.
 */
export function warrantyEndsAt(
  start: Date,
  term: NonNullable<WarrantyTerm>,
  timeZone = DEFAULT_TIME_ZONE,
): Date {
  const from = dayKey(start, timeZone)
  const day =
    term.unit === 'days'
      ? dayKey(startOfDay(dayStart(from, timeZone), timeZone, term.length), timeZone)
      : addMonths(from, term.unit === 'years' ? term.length * 12 : term.length)
  return new Date(startOfDay(dayStart(day, timeZone), timeZone, 1).getTime() - 1)
}

export type WarrantyRuleRow = {
  kind: 'brand' | 'product'
  brand: string | null
  productId: string | null
  length: number | null
  unit: WarrantyUnit | null
  askSerial: boolean
}

/** The warranty of one product: its own rule, else its brand's, else the usual one. */
export function warrantyFor(
  rules: WarrantyRules,
  list: readonly WarrantyRuleRow[],
  item: { productId: string; brand: string | null },
): { term: WarrantyTerm; askSerial: boolean; from: 'product' | 'brand' | 'usual' } {
  const brand = item.brand?.trim().toLowerCase()
  const rule =
    list.find((r) => r.kind === 'product' && r.productId === item.productId) ??
    (brand
      ? list.find((r) => r.kind === 'brand' && r.brand?.trim().toLowerCase() === brand)
      : undefined)
  if (!rule) {
    return {
      term: { length: rules.length, unit: rules.unit },
      askSerial: rules.askSerial,
      from: 'usual',
    }
  }
  return {
    term: rule.length && rule.unit ? { length: rule.length, unit: rule.unit } : null,
    askSerial: rule.askSerial,
    from: rule.kind,
  }
}

/** What the next exchange on an order costs, after `used` earlier ones (declined ones aside). */
export const exchangeFeePaise = (rules: ExchangeRules, used: number): number =>
  used < rules.freePerOrder ? 0 : rules.feePaise

/** What the shopper says is wrong on a warranty claim, in the order they see it. */
export { WARRANTY_PROBLEMS, type WarrantyProblem, warrantyProblemCode } from './reasons'

export const WARRANTY_TEST_RESULTS = ['fault', 'no_fault', 'not_covered'] as const
export type WarrantyTestResult = (typeof WARRANTY_TEST_RESULTS)[number]

export const BRAND_CREDIT_METHODS = [
  'next_purchase_order',
  'bank_transfer',
  'new_item',
  'other',
] as const
export type BrandCreditMethod = (typeof BRAND_CREDIT_METHODS)[number]

/** A fee (or a repair price) the customer still has to pay. */
export const feeDue = (r: { feePaise: number | null; feePaidAt: Date | string | null }): boolean =>
  (r.feePaise ?? 0) > 0 && r.feePaidAt === null

export type AftercareStepKey =
  | 'requested'
  | 'offer'
  | 'approved'
  | 'rejected'
  | 'in_transit'
  | 'received'
  | 'tested'
  | 'sent'
  | 'sent_back'
  | 'resolved'
  | 'cancelled'
export type AftercareStep = { key: AftercareStepKey; at: Date | null; done: boolean }

export type AftercareTimes = {
  kind: 'exchange' | 'warranty'
  status: string
  resolution: string | null
  requestedAt: Date
  approvedAt: Date | null
  rejectedAt: Date | null
  pickupArrangedAt: Date | null
  receivedAt: Date | null
  testedAt: Date | null
  resolvedAt: Date | null
  sentBackAt: Date | null
  /** When the customer still has to answer an offer, or answered it. */
  offer: { answer: 'yes' | 'no' | null; answeredAt: Date | null } | null
  /** When the new item left; null until it has. */
  newItemSentAt: Date | null
}

const step = (key: AftercareStepKey, at: Date | null, done = at !== null): AftercareStep => ({
  key,
  at: done ? at : null,
  done,
})

/** The steps of an exchange or a warranty claim, done or still ahead. */
export function aftercareTimeline(r: AftercareTimes): AftercareStep[] {
  const asked = step('requested', r.requestedAt)
  // The item arrived without a pickup or tracking number: that step never happened.
  const skipped = r.receivedAt && !r.pickupArrangedAt
  const arrival = [
    ...(skipped ? [] : [step('in_transit', r.pickupArrangedAt)]),
    step('received', r.receivedAt),
  ]
  if (r.status === 'cancelled') return [asked, step('cancelled', r.resolvedAt, true)]
  if (r.status === 'rejected') {
    if (!r.receivedAt) return [asked, step('rejected', r.rejectedAt, true)]
    // A claim declined after the test: the item goes back to the customer.
    return [
      asked,
      step('approved', r.approvedAt),
      ...arrival,
      step('tested', r.testedAt),
      step('rejected', r.rejectedAt, true),
      step('sent_back', r.sentBackAt),
    ]
  }
  if (r.kind === 'exchange') {
    const swaps = r.resolution === null || r.resolution === 'exchange'
    return [
      asked,
      ...(r.offer ? [step('offer', r.offer.answeredAt, r.offer.answer === 'yes')] : []),
      step('approved', r.approvedAt),
      ...arrival,
      ...(swaps ? [step('sent', r.newItemSentAt)] : []),
      step('resolved', r.resolvedAt, r.status === 'resolved' && (!swaps || !!r.newItemSentAt)),
    ]
  }
  const goesBack = r.resolution === 'repair' || r.resolution === 'send_back'
  return [
    asked,
    step('approved', r.approvedAt),
    ...arrival,
    step('tested', r.testedAt),
    ...(r.resolution === 'exchange' ? [step('sent', r.newItemSentAt)] : []),
    ...(goesBack ? [step('sent_back', r.sentBackAt)] : []),
    step(
      'resolved',
      r.resolvedAt,
      r.status === 'resolved' && (r.resolution !== 'exchange' || !!r.newItemSentAt),
    ),
  ]
}
