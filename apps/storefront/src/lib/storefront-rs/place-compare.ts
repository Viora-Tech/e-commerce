/** SOURCE OF TRUTH: the placeOrder shadow compare — WHAT: what Rust's place plan
 * (`POST /rs/actions/checkout/place-plan`, apps/storefront-rs/src/actions/checkout/place_plan.rs)
 * is asked with (`planInputOf`), what TS actually wrote for an order (`loadWrittenOrder`), and the
 * field-by-field differences (`comparePlacePlan`) / WHY: placeOrder moves to Rust only after Rust's
 * plan agrees with TS on real orders (docs/actions-plan.md item 3); no Next imports, so the parity
 * harness (apps/storefront-rs/tools/actions_parity) uses the same compare.
 */
import type { PlaceOrderInput } from '@commerce/core'
import {
  fulfillmentOrder,
  fulfillmentOrderLine,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  type StoreTx,
} from '@commerce/db'
import { and, asc, eq, gte, inArray, notInArray, sql } from 'drizzle-orm'

/** The outbox events the plan covers (`createOrder`); the rest are not compared. */
const PLANNED_EVENTS = ['order.placed', 'order.transfer_requested', 'order.cod_confirm_requested']
/** A clock between the app and the database may differ a little. */
const SKEW_MS = 5_000

/** When a uuid v7 was made (its first 48 bits), in ms. */
const uuidV7Ms = (id: string): number => Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16)

/** The JSON half of placeOrder's input (functions, keys and the secret stay out). */
export function planInputOf(input: PlaceOrderInput): Record<string, unknown> {
  const p = input.paymentProvider
  return {
    cartId: input.cartId,
    ...(input.marketId !== undefined ? { marketId: input.marketId } : {}),
    paymentProvider: {
      id: p.id,
      label: p.label,
      mode: p.mode ?? null,
      chargesPresentment: p.chargesPresentment === true,
    },
    checkoutDeviceId: input.checkoutDeviceId ?? null,
    ...(input.checkout ? { checkout: input.checkout } : {}),
    ...(input.discountCode !== undefined ? { discountCode: input.discountCode } : {}),
    giftCardIds: input.giftCardIds ?? [],
    storeCredit: input.storeCredit ?? null,
    shippingRateId: input.shippingRateId ?? null,
    delivery: input.delivery ?? null,
    courierQuoter: !!input.courierQuoter,
    orderAgain: input.orderAgain === true,
    adClickDeclined: input.adClickDeclined === true,
    shownTotal: input.shownTotal ?? null,
  }
}

/** Rust's answer: a plan, or the refusal TS would have thrown. */
export type PlacePlan = {
  refused: { code: string; detail: unknown } | null
  order?: Record<string, unknown>
  lines?: Record<string, unknown>[]
  parcels?: Record<string, unknown>[]
  draft?: { holdMinutes: number; reuseId: string | null } | null
  attempt?: { provider: string; amountPaise: number } | null
  outbox?: string[]
  notes?: string[]
}

export type WrittenOrder = {
  order: Record<string, unknown>
  lines: Record<string, unknown>[]
  parcels: Record<string, unknown>[]
  reused: boolean
  orderId: string
  attempt: { provider: string; amountPaise: number } | null
  outbox: string[]
  notes: string[]
}

/** What TS wrote for `orderId`, in the plan's shape. `startedAt`: just before placeOrder ran. */
export async function loadWrittenOrder(
  tx: StoreTx,
  orderId: string,
  startedAt: Date,
): Promise<WrittenOrder | null> {
  const [o] = await tx.select().from(order).where(eq(order.id, orderId))
  if (!o) return null
  const tax = (o.taxBreakdown ?? {}) as Record<string, unknown>
  const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, orderId))
  const parcels = await tx
    .select()
    .from(fulfillmentOrder)
    .where(eq(fulfillmentOrder.orderId, orderId))
    .orderBy(asc(fulfillmentOrder.position))
  const parcelLines = parcels.length
    ? await tx
        .select({
          parcel: fulfillmentOrderLine.fulfillmentOrderId,
          variantId: orderLine.variantId,
          quantity: fulfillmentOrderLine.quantity,
        })
        .from(fulfillmentOrderLine)
        .innerJoin(orderLine, eq(orderLine.id, fulfillmentOrderLine.orderLineId))
        .where(
          inArray(
            fulfillmentOrderLine.fulfillmentOrderId,
            parcels.map((p) => p.id),
          ),
        )
    : []
  const [pay] = await tx
    .select({ provider: payment.provider, amountPaise: payment.amountPaise })
    .from(payment)
    .where(
      and(
        eq(payment.orderId, orderId),
        notInArray(payment.provider, ['gift_card', 'store_credit']),
      ),
    )
    .orderBy(asc(payment.attempt), asc(payment.id))
    .limit(1)
  const since = new Date(startedAt.getTime() - SKEW_MS)
  const events = await tx
    .select({ type: outboxEvent.type })
    .from(outboxEvent)
    .where(
      and(
        sql`${outboxEvent.payload}->>'orderId' = ${orderId}`,
        inArray(outboxEvent.type, PLANNED_EVENTS),
        gte(outboxEvent.createdAt, since),
      ),
    )
  const notes = await tx
    .select({ body: orderNote.body })
    .from(orderNote)
    .where(
      and(
        eq(orderNote.orderId, orderId),
        eq(orderNote.author, 'system'),
        gte(orderNote.createdAt, since),
      ),
    )
  return {
    order: {
      status: o.status,
      subtotalPaise: o.subtotalPaise,
      discountPaise: o.discountPaise,
      shippingPaise: o.shippingPaise,
      paymentAdjustmentPaise: o.paymentAdjustmentPaise,
      paymentAdjustmentLabel: o.paymentAdjustmentLabel,
      totalPaise: o.totalPaise,
      tax: {
        taxPaise: o.taxPaise,
        cgstPaise: tax.cgstPaise ?? 0,
        sgstPaise: tax.sgstPaise ?? 0,
        igstPaise: tax.igstPaise ?? 0,
      },
      taxRegime: o.taxRegime,
      gstRegistrationId: o.gstRegistrationId,
      discountId: o.discountId,
      discountCode: o.discountCode,
      discountLabel: o.discountLabel,
      shippingRateId: o.shippingRateId,
      shippingRateName: o.shippingRateName,
      paymentMethod: o.paymentMethod,
      isTest: o.isTest,
      email: o.email,
      phone: o.phone,
      buyerGstin: o.buyerGstin,
      buyerBusinessName: o.buyerBusinessName,
      customerNote: o.customerNote,
      checkoutDeviceId: o.checkoutDeviceId,
      tags: o.tags,
      depositPaise: o.depositPaise,
      balanceDuePaise: o.balanceDuePaise,
      marketId: o.marketId,
      cartId: o.cartId,
    },
    lines: lines.map((l) => ({
      variantId: l.variantId,
      title: l.title,
      variantTitle: l.variantTitle,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      gstRatePercent: l.gstRatePercent,
      hsCode: l.hsCode,
      giftCard: l.giftCard,
      requiresShipping: l.requiresShipping,
      dealExtra: l.dealExtra ?? null,
      preorder: l.preorder,
      preorderCampaignId: l.preorderCampaignId,
      costAtSalePaise: l.costAtSalePaise,
    })),
    parcels: parcels.map((p) => ({
      locationId: p.locationId,
      status: p.status,
      needsTransfer: p.needsTransfer,
      subtotalPaise: p.subtotalPaise,
      discountPaise: p.discountPaise,
      adjustmentPaise: p.adjustmentPaise,
      shippingPaise: p.shippingPaise,
      totalPaise: p.totalPaise,
      taxPaise: p.taxPaise,
      gstRegistrationId: p.gstRegistrationId,
      lines: parcelLines
        .filter((l) => l.parcel === p.id)
        .map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
    })),
    // The shopper's open draft written again: its id (uuid v7, made by this app's clock, as
    // `startedAt` is) was made before this checkout.
    reused: o.status === 'draft' && uuidV7Ms(o.id) < startedAt.getTime(),
    orderId,
    attempt: pay ? { provider: pay.provider, amountPaise: pay.amountPaise } : null,
    outbox: events.map((e) => e.type),
    notes: notes.map((n) => n.body),
  }
}

export type PlanDiff = { field: string; ts: string; rs: string }

/** JSON with object keys sorted, so key order never reads as a difference. */
function canon(v: unknown): string {
  if (v === undefined) return 'null'
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
    .join(',')}}`
}

const sorted = (xs: readonly unknown[]): string => canon(xs.map(canon).sort())

/** A parcel's lines as one sorted list (the order lines are inserted in no fixed order). */
const parcelKey = (p: Record<string, unknown>) => ({
  ...p,
  lines: ((p.lines as Record<string, unknown>[]) ?? []).map(canon).sort(),
})

/**
 * Every field where Rust's plan and what TS wrote disagree. A refusal Rust predicted for an order
 * TS placed is one difference (`refused`). Lines compare as a set; parcels in position order.
 */
export function comparePlacePlan(plan: PlacePlan, written: WrittenOrder): PlanDiff[] {
  if (plan.refused) {
    return [{ field: 'refused', ts: 'placed', rs: canon(plan.refused) }]
  }
  const diffs: PlanDiff[] = []
  const check = (field: string, ts: string, rs: string) => {
    if (ts !== rs) diffs.push({ field, ts, rs })
  }
  const planned = plan.order ?? {}
  for (const [k, tsValue] of Object.entries(written.order)) {
    const rsValue = planned[k]
    if (k === 'tags')
      check('order.tags', sorted((tsValue as string[]) ?? []), sorted((rsValue as string[]) ?? []))
    else check(`order.${k}`, canon(tsValue), canon(rsValue))
  }
  check('lines', sorted(written.lines), sorted(plan.lines ?? []))
  const rsParcels = plan.parcels ?? []
  check('parcels.count', String(written.parcels.length), String(rsParcels.length))
  written.parcels.forEach((p, i) => {
    const r = rsParcels[i]
    if (r) check(`parcels.${i}`, canon(parcelKey(p)), canon(parcelKey(r)))
  })
  const reuseId = plan.draft?.reuseId ?? null
  check('draft.reused', String(written.reused), String(!!reuseId))
  if (written.reused && reuseId) check('draft.reuseId', written.orderId, reuseId)
  check('attempt', canon(written.attempt), canon(plan.attempt ?? null))
  check('outbox', sorted([...new Set(written.outbox)]), sorted([...new Set(plan.outbox ?? [])]))
  check('notes', sorted(written.notes), sorted(plan.notes ?? []))
  return diffs
}
