/** SOURCE OF TRUTH: returns policy, reasons, eligibility, status timeline — WHAT: the store's return rules (stored on `store.returns`), the plain-language reason list, which order lines can still go back and the steps a return moves through / WHY: the storefront form, the admin Returns pages, Settings and the emails must all agree, and client code needs it without a database import */
import { z } from 'zod'

/*
 * Pure: no database import, so the storefront and admin client components can
 * use it through `@commerce/core/returns`.
 */

import { ExchangeRulesSchema, RefundFeeSchema, WarrantyRulesSchema } from './aftercare-rules'
// The reason list has no zod, so the storefront's return form can import it in the browser
// (`@commerce/core/return-reasons`); re-exported here so nothing else changes.
import {
  CUSTOM_REASON_MAX_LENGTH,
  MAX_CUSTOM_REASONS,
  RETURN_REASONS,
  type ReturnReason,
} from './reasons'

export * from './aftercare-rules'
export {
  CUSTOM_REASON_MAX_LENGTH,
  CUSTOM_REASON_PREFIX,
  customReasonCode,
  MAX_CUSTOM_REASONS,
  RETURN_REASON_LABELS,
  RETURN_REASONS,
  type ReturnReason,
  returnReasonLabel,
  WARRANTY_PROBLEM_LABELS,
} from './reasons'

/** Reasons on by default: problems with the product, not "changed my mind". */
export const DEFAULT_RETURN_REASONS: ReturnReason[] = [
  'damaged',
  'wrong_item',
  'not_as_described',
  'quality',
  'other',
]

export const RETURN_REFUND_METHODS = ['original', 'store_credit'] as const
export type ReturnRefundMethod = (typeof RETURN_REFUND_METHODS)[number]

/** Both off until the merchant turns them on (owner, 22 Dec 2026). */
export const SelfServiceSchema = z.object({
  /** Customers can cancel orders before they ship (a paid one waits for staff to refund). */
  cancel: z.boolean().default(false),
  /** Customers can change the delivery address before they ship. */
  changeAddress: z.boolean().default(false),
})

/** schema.org refund types Google reads (`refundType`), in our words. */
export const GOOGLE_REFUND_TYPES = ['full', 'store_credit', 'exchange'] as const
/** schema.org return methods Google reads (`returnMethod`). */
export const GOOGLE_RETURN_METHODS = ['mail', 'in_store', 'kiosk'] as const
/** schema.org return fees Google reads (`returnFees`); a fixed amount is not offered yet. */
export const GOOGLE_RETURN_FEES = ['free', 'customer'] as const

/**
 * "Returns shown to Google": the written refund policy's terms for the store's structured data
 * (product offers and the home page's store markup), apart from the online return requests
 * switch above. A store that never saved it keeps the markup made from that switch. Unset
 * fields (method, fees, refund type) are left out of the markup rather than guessed.
 */
export const GoogleReturnsSchema = z.object({
  /** The policy takes items back at all (faulty items count). */
  accepts: z.boolean().default(true),
  /** Days after delivery, as the policy page says. */
  windowDays: z.number().int().min(1).max(365).default(7),
  refundType: z.enum(GOOGLE_REFUND_TYPES).nullable().default(null),
  returnMethod: z.enum(GOOGLE_RETURN_METHODS).nullable().default(null),
  returnFees: z.enum(GOOGLE_RETURN_FEES).nullable().default(null),
})
export type GoogleReturns = z.infer<typeof GoogleReturnsSchema>

export const ReturnPolicySchema = z.object({
  /** Shoppers can ask for a return from their account. */
  enabled: z.boolean().default(true),
  /** Days after delivery a shopper can ask. */
  windowDays: z.number().int().min(1).max(90).default(7),
  reasons: z
    .array(z.enum(RETURN_REASONS))
    .min(1)
    .default(DEFAULT_RETURN_REASONS)
    .transform((r) => RETURN_REASONS.filter((code) => r.includes(code))),
  /** The merchant's own reasons, in their words, shown after the built-in ones (#180). */
  customReasons: z
    .array(z.string().trim().min(1).max(CUSTOM_REASON_MAX_LENGTH))
    .max(MAX_CUSTOM_REASONS)
    .default([])
    .transform((r) => [...new Set(r)]),
  /** Put items back in stock as soon as they arrive in good condition. */
  restockAutomatically: z.boolean().default(true),
  /** What the admin suggests first when giving money back. */
  refundMethod: z.enum(RETURN_REFUND_METHODS).default('original'),
  /** Shoppers can ask for the same product in another variant (a size swap) instead of money. */
  exchanges: z.boolean().default(false),
  /** How exchanges work once they are on (returns/aftercare-rules.ts). */
  exchange: ExchangeRulesSchema.prefault({}),
  /** Warranty claims, off until the merchant turns them on. */
  warranty: WarrantyRulesSchema.prefault({}),
  /**
   * Approve a shopper's request at once when its reason is on this list and its value is at or
   * under the limit (0: any value). The merchant still arranges the pickup and checks the parcel.
   */
  autoApprove: z
    .object({
      enabled: z.boolean().default(false),
      reasons: z
        .array(z.enum(RETURN_REASONS))
        .default(['damaged', 'wrong_item'])
        .transform((r) => RETURN_REASONS.filter((code) => r.includes(code))),
      maxValuePaise: z.number().int().min(0).default(0),
    })
    .prefault({}),
  /** Every new request waits for a person: the auto-approve rule is skipped. */
  reviewEvery: z.boolean().default(false),
  /** A shopper may open one return, exchange or claim per order; staff are not held to it. */
  onePerOrder: z.boolean().default(false),
  /** A video is required when the reason is "damaged" or "wrong item". */
  unboxingVideo: z.boolean().default(false),
  /** Show the "Return or claim" link in emails and the shop's footer. */
  showLink: z.boolean().default(true),
  /** Kept back from refunds only (not exchanges or claims); see `refundFeeFor`. */
  refundFee: RefundFeeSchema.prefault({}),
  /** Shopper self-service on the order page before it ships (`order/shopper-self-service.ts`). */
  selfService: SelfServiceSchema.prefault({}),
  /** What the structured data says about returns; null until the merchant saves it. */
  shownToGoogle: GoogleReturnsSchema.nullable().default(null),
})
export type ReturnPolicy = z.infer<typeof ReturnPolicySchema>

export const defaultReturnPolicy: ReturnPolicy = ReturnPolicySchema.parse({})

export function parseReturnPolicy(raw: unknown): ReturnPolicy {
  const r = ReturnPolicySchema.safeParse(raw ?? {})
  return r.success ? r.data : defaultReturnPolicy
}

/** Mirrors the `return_request.status` column. */
export const RETURN_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'in_transit',
  'received',
  'resolved',
  'cancelled',
] as const
export type ReturnStatus = (typeof RETURN_STATUSES)[number]

export const RETURN_KINDS = ['return', 'rto', 'exchange', 'warranty'] as const
export type ReturnKind = (typeof RETURN_KINDS)[number]

export const RETURN_RESOLUTIONS = [
  'refund',
  'exchange',
  'store_credit',
  'reship',
  'none',
  'repair',
  'send_back',
] as const
export type ReturnResolution = (typeof RETURN_RESOLUTIONS)[number]

/** What a shopper can ask for on the return form (`return_request.preferred_resolution`). */
export const RETURN_PREFERENCES = ['refund', 'exchange', 'store_credit'] as const
export type ReturnPreference = (typeof RETURN_PREFERENCES)[number]

/** Whether the store's auto-approve rule takes this shopper request without a person. */
export function qualifiesForAutoApprove(
  policy: ReturnPolicy,
  request: { reason: string; valuePaise: number; requestedBy: 'customer' | 'merchant' },
): boolean {
  const rule = policy.autoApprove
  if (policy.reviewEvery) return false
  if (!rule.enabled || request.requestedBy !== 'customer') return false
  if (!(rule.reasons as readonly string[]).includes(request.reason)) return false
  return rule.maxValuePaise === 0 || request.valuePaise <= rule.maxValuePaise
}

/** Returns someone still has to act on (the admin "Needs action" filter). */
export const OPEN_RETURN_STATUSES: readonly ReturnStatus[] = [
  'requested',
  'approved',
  'in_transit',
  'received',
]

/** Returns that count against an order line's returnable quantity. */
export const ACTIVE_RETURN_STATUSES: readonly ReturnStatus[] = [
  'requested',
  'approved',
  'in_transit',
  'received',
  'resolved',
]

/** A return (or RTO) whose goods are back with the merchant. */
export const RECEIVED_RETURN_STATUSES: readonly ReturnStatus[] = ['received', 'resolved']

export const returnLabel = (n: number): string => `R-${n}`

const DAY_MS = 86_400_000

export type EligibilityLine = {
  id: string
  quantity: number
  fulfilledQuantity: number
  giftCard: boolean
}

export type EligibilityInput = {
  policy: ReturnPolicy
  /** Order lifecycle status. */
  status: string
  /** When the parcel reached the shopper; null when it has not (yet). */
  deliveredAt: Date | null
  lines: readonly EligibilityLine[]
  /** Units of each order line already in a live return. */
  alreadyReturning: ReadonlyMap<string, number>
  now: Date
}

export type LineEligibility = {
  lineId: string
  /** Units the shopper can still send back. */
  returnable: number
  why: 'ok' | 'gift_card' | 'not_shipped' | 'already_returning'
}

export type Eligibility = {
  open: boolean
  why: 'ok' | 'disabled' | 'cancelled' | 'not_delivered' | 'window_closed' | 'nothing_left'
  /** Last moment a request is accepted; null before delivery. */
  closesAt: Date | null
  /** Whole days left in the window (0 on the last day). */
  daysLeft: number | null
  lines: LineEligibility[]
}

/**
 * Whether a shopper can ask for a return on this order, and how many units of
 * each line. The window counts from delivery. Gift cards never go back.
 */
export function returnEligibility(input: EligibilityInput): Eligibility {
  const lines: LineEligibility[] = input.lines.map((l) => {
    if (l.giftCard) return { lineId: l.id, returnable: 0, why: 'gift_card' }
    const shipped = Math.max(0, Math.min(l.fulfilledQuantity, l.quantity))
    if (shipped === 0) return { lineId: l.id, returnable: 0, why: 'not_shipped' }
    const left = shipped - (input.alreadyReturning.get(l.id) ?? 0)
    return left > 0
      ? { lineId: l.id, returnable: left, why: 'ok' }
      : { lineId: l.id, returnable: 0, why: 'already_returning' }
  })
  const closesAt = input.deliveredAt
    ? new Date(input.deliveredAt.getTime() + input.policy.windowDays * DAY_MS)
    : null
  const daysLeft = closesAt
    ? Math.max(0, Math.floor((closesAt.getTime() - input.now.getTime()) / DAY_MS))
    : null
  const closed = (why: Eligibility['why']): Eligibility => ({
    open: false,
    why,
    closesAt,
    daysLeft,
    lines,
  })
  if (!input.policy.enabled) return closed('disabled')
  if (input.status === 'cancelled' || input.status === 'draft') return closed('cancelled')
  if (!input.deliveredAt || !closesAt) return closed('not_delivered')
  if (input.now.getTime() > closesAt.getTime()) return closed('window_closed')
  if (!lines.some((l) => l.returnable > 0)) return closed('nothing_left')
  return { open: true, why: 'ok', closesAt, daysLeft, lines }
}

export type ReturnTimes = {
  status: ReturnStatus
  kind: ReturnKind
  pickupMethod: 'courier' | 'customer' | null
  requestedAt: Date
  approvedAt: Date | null
  rejectedAt: Date | null
  pickupArrangedAt: Date | null
  receivedAt: Date | null
  resolvedAt: Date | null
}

export type TimelineStepKey =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'in_transit'
  | 'received'
  | 'resolved'
  | 'cancelled'

export type TimelineStep = { key: TimelineStepKey; at: Date | null; done: boolean }

/**
 * The steps a return goes through, done or still ahead, for the shopper's and
 * the merchant's timeline. A rejected or cancelled return stops there. An RTO
 * starts at "received": the courier brought it back.
 */
export function returnTimeline(r: ReturnTimes): TimelineStep[] {
  if (r.kind === 'rto') {
    return [
      { key: 'received', at: r.receivedAt ?? r.requestedAt, done: true },
      { key: 'resolved', at: r.resolvedAt, done: r.status === 'resolved' },
    ]
  }
  const requested: TimelineStep = { key: 'requested', at: r.requestedAt, done: true }
  if (r.status === 'rejected') {
    return [requested, { key: 'rejected', at: r.rejectedAt, done: true }]
  }
  if (r.status === 'cancelled') {
    return [requested, { key: 'cancelled', at: r.resolvedAt, done: true }]
  }
  return [
    requested,
    { key: 'approved', at: r.approvedAt, done: r.approvedAt !== null },
    { key: 'in_transit', at: r.pickupArrangedAt, done: r.pickupArrangedAt !== null },
    { key: 'received', at: r.receivedAt, done: r.receivedAt !== null },
    { key: 'resolved', at: r.resolvedAt, done: r.status === 'resolved' },
  ]
}

/** What the merchant may do next, so the admin shows only buttons that work. */
export function returnActions(r: {
  status: ReturnStatus
  kind: ReturnKind
  restockedAt: Date | string | null
  resolution?: ReturnResolution | null | undefined
}) {
  const received = RECEIVED_RETURN_STATUSES.includes(r.status)
  // An RTO starts at "received"; everything else is asked for, decided on, then sent back.
  const asked = r.kind !== 'rto'
  return {
    approve: asked && r.status === 'requested',
    reject: asked && (r.status === 'requested' || r.status === 'approved'),
    arrangePickup: asked && r.status === 'approved',
    receive: asked && (r.status === 'approved' || r.status === 'in_transit'),
    resolve: r.status === 'received',
    restock: received && r.restockedAt === null && r.resolution !== 'reship',
  }
}

/** The value of what goes back, before any discount: the default refund suggestion. */
export function returnedValuePaise(
  lines: readonly { quantity: number; unitPricePaise: number }[],
): number {
  return lines.reduce((sum, l) => sum + l.quantity * l.unitPricePaise, 0)
}
