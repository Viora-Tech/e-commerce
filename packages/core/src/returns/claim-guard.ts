/** SOURCE OF TRUTH: keeping warranty claims fair — WHAT: "Block from claims" per customer, the shop's "at most N claims in M months" rule, one claim per item (none again after one was refused), the "risky customer" facts staff see, and the count of claims waiting for the shop / WHY: the account claim page, the "Return or claim" page and `requestWarranty` must refuse the same shopper for the same reason, and the admin badges must count the same way (owner, 22 Dec 2026) */
import { customer, order, returnRequest, returnRequestLine } from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import type { ReturnPolicy } from './policy'

const CLAIM_GUARD_CODES = [
  'CLAIM_CUSTOMER_BLOCKED',
  'CLAIM_LIMIT_REACHED',
  'CLAIM_ITEM_REFUSED',
] as const
export type ClaimGuardCode = (typeof CLAIM_GUARD_CODES)[number]

const MESSAGES: Record<ClaimGuardCode, string> = {
  CLAIM_CUSTOMER_BLOCKED: 'Please contact us about a warranty claim. We will sort it out with you.',
  CLAIM_LIMIT_REACHED:
    'You have made the most warranty claims we take online for now. Please contact us.',
  CLAIM_ITEM_REFUSED:
    'A claim on this item was already declined. Please contact us if something has changed.',
}

/** A shopper's claim the shop's abuse rules refuse; `message` is plain words for the shopper. */
export class ClaimRefused extends CommerceError {
  override readonly code: ClaimGuardCode
  constructor(code: ClaimGuardCode, storeId?: string) {
    super(code, MESSAGES[code], { storeId })
    this.code = code
  }
}

/** Claims or returns in a year from which staff see the "check this customer" badge. */
export const CLAIM_RISK_AT = 2
/** The window the risk badge counts over. */
export const CLAIM_RISK_MONTHS = 12

/** Who blocked the customer from claims, and when; null when they are not blocked. */
export async function claimsBlock(
  ctx: StoreContext,
  customerId: string,
): Promise<{ at: Date; by: string | null } | null> {
  const [row] = await ctx.tx
    .select({ at: customer.claimsBlockedAt, by: customer.claimsBlockedBy })
    .from(customer)
    .where(and(eq(customer.storeId, ctx.storeId), eq(customer.id, customerId)))
  return row?.at ? { at: row.at, by: row.by } : null
}

/** "Block from claims" or "Allow claims again"; `by` is the staff member's email. */
export async function setClaimsBlocked(
  ctx: StoreContext,
  customerId: string,
  blocked: boolean,
  by: string | null,
): Promise<{ at: Date; by: string | null } | null> {
  const [row] = await ctx.tx
    .update(customer)
    .set(
      blocked
        ? { claimsBlockedAt: new Date(), claimsBlockedBy: by, updatedAt: new Date() }
        : { claimsBlockedAt: null, claimsBlockedBy: null, updatedAt: new Date() },
    )
    .where(and(eq(customer.storeId, ctx.storeId), eq(customer.id, customerId)))
    .returning({ at: customer.claimsBlockedAt, by: customer.claimsBlockedBy })
  if (!row)
    throw new CommerceError('CUSTOMER_NOT_FOUND', 'Customer not found', {
      storeId: ctx.storeId,
    })
  return row.at ? { at: row.at, by: row.by } : null
}

/** The customer's claims (not cancelled ones) asked for in the last `months` months. */
async function claimsSince(
  ctx: StoreContext,
  customerId: string,
  months: number,
  now: Date,
): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(returnRequest)
    .innerJoin(order, eq(order.id, returnRequest.orderId))
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(order.customerId, customerId),
        eq(returnRequest.kind, 'warranty'),
        ne(returnRequest.status, 'cancelled'),
        sql`${returnRequest.requestedAt} >= ${now.toISOString()}::timestamptz - make_interval(months => ${months}::int)`,
      ),
    )
  return Number(row?.n ?? 0)
}

/**
 * Why this customer can not open a claim online at all, or null. A guest order (no customer)
 * is never refused here. Staff opening a claim for them are not held to it.
 */
export async function shopperClaimsClosed(
  ctx: StoreContext,
  policy: Pick<ReturnPolicy, 'warranty'>,
  customerId: string | null | undefined,
  now = new Date(),
): Promise<ClaimGuardCode | null> {
  if (!customerId) return null
  if (await claimsBlock(ctx, customerId)) return 'CLAIM_CUSTOMER_BLOCKED'
  const limit = policy.warranty.limit
  if (limit.enabled && (await claimsSince(ctx, customerId, limit.months, now)) >= limit.claims) {
    return 'CLAIM_LIMIT_REACHED'
  }
  return null
}

/** Units of this order line whose claim staff declined. */
export async function refusedClaimUnits(ctx: StoreContext, orderLineId: string): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`coalesce(sum(${returnRequestLine.quantity}), 0)::int` })
    .from(returnRequestLine)
    .innerJoin(returnRequest, eq(returnRequest.id, returnRequestLine.returnRequestId))
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequestLine.orderLineId, orderLineId),
        eq(returnRequest.kind, 'warranty'),
        eq(returnRequest.status, 'rejected'),
      ),
    )
  return Number(row?.n ?? 0)
}

/**
 * Refuses a shopper's claim the abuse rules do not take: blocked, over the shop's limit, or an
 * item whose claim was declined (an open claim already uses up the unit in `claimable`).
 * The limit spans orders, so the customer row is locked first: two claims at once (on two
 * orders) wait for each other and can not both pass it.
 */
export async function checkShopperClaim(
  ctx: StoreContext,
  policy: Pick<ReturnPolicy, 'warranty'>,
  input: {
    customerId: string | null
    orderLineId: string
    claimable: number
    now?: Date | undefined
  },
): Promise<void> {
  if (input.customerId && policy.warranty.limit.enabled) {
    await ctx.tx
      .select({ id: customer.id })
      .from(customer)
      .where(and(eq(customer.storeId, ctx.storeId), eq(customer.id, input.customerId)))
      .for('update')
  }
  const closed = await shopperClaimsClosed(ctx, policy, input.customerId, input.now)
  if (closed) throw new ClaimRefused(closed, ctx.storeId)
  if (input.claimable - (await refusedClaimUnits(ctx, input.orderLineId)) < 1) {
    throw new ClaimRefused('CLAIM_ITEM_REFUSED', ctx.storeId)
  }
}

export type ClaimRisk = { claims: number; returns: number; risky: boolean }

/**
 * Each customer's claims and returns (exchanges count as returns, RTO does not) in the last
 * 12 months, and whether that reaches the "check this customer" badge. Never blocks anything.
 */
export async function claimRiskFor(
  ctx: StoreContext,
  customerIds: readonly string[],
  now = new Date(),
): Promise<Map<string, ClaimRisk>> {
  const out = new Map<string, ClaimRisk>()
  const ids = [...new Set(customerIds)]
  if (ids.length === 0) return out
  const rows = await ctx.tx
    .select({
      customerId: order.customerId,
      claims: sql<number>`count(*) filter (where ${returnRequest.kind} = 'warranty')::int`,
      returns: sql<number>`count(*) filter (where ${returnRequest.kind} in ('return', 'exchange'))::int`,
    })
    .from(returnRequest)
    .innerJoin(order, eq(order.id, returnRequest.orderId))
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        inArray(order.customerId, ids),
        ne(returnRequest.status, 'cancelled'),
        sql`${returnRequest.requestedAt} >= ${now.toISOString()}::timestamptz - make_interval(months => ${CLAIM_RISK_MONTHS}::int)`,
      ),
    )
    .groupBy(order.customerId)
  for (const r of rows) {
    if (!r.customerId) continue
    const claims = Number(r.claims)
    const returns = Number(r.returns)
    out.set(r.customerId, {
      claims,
      returns,
      risky: claims >= CLAIM_RISK_AT || returns >= CLAIM_RISK_AT,
    })
  }
  return out
}

/** Claims waiting for the shop: new ones to answer and received items to test or settle. */
export async function pendingClaimCount(ctx: StoreContext): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.kind, 'warranty'),
        inArray(returnRequest.status, ['requested', 'received']),
      ),
    )
  return Number(row?.n ?? 0)
}
