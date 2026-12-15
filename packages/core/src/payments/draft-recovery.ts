/**
 * SOURCE OF TRUTH KEYWORDS: recoverPaidCheckoutDrafts, draftCheckDue, withSwitchedOffGateways
 * WHAT:  asks the gateway about checkout drafts still waiting for payment, and records the ones
 *        that were paid, which turns them into numbered orders.
 * WHY:   a draft became an order only when the gateway's webhook or the shopper's return arrived.
 *        A shopper who paid and closed the gateway's page with no webhook had paid for nothing
 *        (Snapmint's live test, 15 Dec 2026). `expiry.ts` does this for placed orders only.
 * WHERE: the worker's minute tick (apps/worker/src/payments-expiry.ts).
 */
import { type Db, order, payment, withStore } from '@commerce/db'
import type { PaymentProvider } from '@commerce/payments'
import { and, asc, eq, gt, isNotNull, notInArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { openCheckoutDraftWhere } from '../order/checkout-draft'
import { CHECKOUT_DRAFT_EXPIRY_DAYS } from './checkout-drafts'
import { applyPaymentStatus } from './confirm'
import { EXPIRY_EXEMPT_METHODS } from './expiry'
import type { PaymentSettings } from './settings'

const HOUR = 60
const DAY = 24 * HOUR

/** Tries asked about per store per run; a gateway is never flooded. */
const BATCH = 25

/**
 * Whether a try this many minutes old is asked about on this minute's tick: every 5 minutes in
 * the first hour, every hour in the first day, then once a day until the draft expires.
 */
export function draftCheckDue(ageMinutes: number): boolean {
  const age = Math.floor(ageMinutes)
  if (age < 5 || age > CHECKOUT_DRAFT_EXPIRY_DAYS * DAY) return false
  if (age <= HOUR) return age % 5 === 0
  if (age <= DAY) return age % HOUR === 0
  return age % DAY === 0
}

/**
 * The store's settings with its switched-off gateways back on, only to ask them about payments
 * already started: switching a gateway off must not lose a payment in flight. Never for checkout.
 */
export function withSwitchedOffGateways(settings: PaymentSettings): PaymentSettings {
  const off = Object.values(settings.inactive ?? {}).flat()
  return { ...settings, enabled: [...new Set([...settings.enabled, ...off])], inactive: {} }
}

async function draftTriesToCheck(ctx: StoreContext, now: Date) {
  const since = new Date(now.getTime() - (CHECKOUT_DRAFT_EXPIRY_DAYS * DAY + 1) * 60_000)
  const rows = await ctx.tx
    .select({
      id: payment.id,
      orderId: payment.orderId,
      provider: payment.provider,
      providerRef: payment.providerRef,
      createdAt: payment.createdAt,
    })
    .from(payment)
    .innerJoin(order, eq(order.id, payment.orderId))
    .where(
      and(
        openCheckoutDraftWhere(),
        eq(payment.purpose, 'order'),
        isNotNull(payment.checkoutSession),
        // A failed or cancelled try can still be paid inside its gateway order.
        notInArray(payment.status, ['captured', 'refunded']),
        notInArray(payment.provider, [...EXPIRY_EXEMPT_METHODS]),
        gt(payment.createdAt, since),
      ),
    )
    .orderBy(asc(payment.createdAt))
  return rows
    .filter((r) => draftCheckDue((now.getTime() - r.createdAt.getTime()) / 60_000))
    .slice(0, BATCH)
}

export type DraftRecovery = {
  orderId: string
  result: 'paid' | 'unpaid' | 'skipped'
  reason?: string
}

/** One store's run. The gateway is asked outside any transaction; one failure never stops the rest. */
export async function recoverPaidCheckoutDrafts(
  db: Db,
  storeId: string,
  providers: readonly PaymentProvider[],
  now: Date = new Date(),
): Promise<DraftRecovery[]> {
  const tries = await withStore(db, storeId, (tx) => draftTriesToCheck({ storeId, tx }, now))
  const out: DraftRecovery[] = []
  for (const t of tries) {
    const provider = providers.find((p) => p.id === t.provider)
    if (!provider) {
      out.push({ orderId: t.orderId, result: 'skipped', reason: `${t.provider} not connected` })
      continue
    }
    try {
      const truth = await provider.fetchStatus(t.providerRef)
      if (truth.status !== 'captured') {
        out.push({ orderId: t.orderId, result: 'unpaid' })
        continue
      }
      const applied = await withStore(db, storeId, (tx) =>
        applyPaymentStatus(
          { storeId, tx },
          { paymentId: t.id, status: 'captured', providerPaymentId: truth.providerPaymentId },
        ),
      )
      out.push(
        applied?.becameCaptured
          ? { orderId: t.orderId, result: 'paid' }
          : {
              orderId: t.orderId,
              result: 'skipped',
              reason: applied?.refundNeeded ? 'captured, refund needed' : 'already recorded',
            },
      )
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      out.push({ orderId: t.orderId, result: 'skipped', reason: `gateway check failed: ${reason}` })
    }
  }
  return out
}
