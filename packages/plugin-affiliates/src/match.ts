/** SOURCE OF TRUTH: affiliate order matching — WHAT: which affiliate (and program) an order earns for / WHY: coupon, link and lifetime binding must be checked in one fixed order */
import { order, type StoreTx } from '@commerce/db'
import { and, asc, eq, isNotNull, isNull, ne, notInArray, or, type SQL, sql } from 'drizzle-orm'
import { couponCodeWas, linkCodeIs } from './codes'
import { withinCookieWindow, withinLifetime } from './hold'
import { programOf } from './programs'
import { affiliate, affiliateCommission, affiliateOrderTerms } from './schema'
import { type AffiliateSettings, type StoreAffiliateSettings, withProgramRules } from './settings'

type AffiliateRow = typeof affiliate.$inferSelect
type OrderRow = typeof order.$inferSelect

async function approvedAffiliateBy(
  tx: StoreTx,
  storeId: string,
  where: SQL,
): Promise<AffiliateRow | null> {
  const [row] = await tx
    .select()
    .from(affiliate)
    .where(and(eq(affiliate.storeId, storeId), eq(affiliate.status, 'approved'), where))
  return row ?? null
}

/** Earlier live orders by the same customer (account, else email), for first-order programs. */
export async function earlierOrders(tx: StoreTx, o: OrderRow): Promise<number> {
  const who = o.customerId
    ? eq(order.customerId, o.customerId)
    : o.email
      ? sql`lower(${order.email}) = ${o.email.toLowerCase()}`
      : null
  if (!who) return 0
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(order)
    .where(
      and(
        who,
        ne(order.id, o.id),
        sql`${order.placedAt} < ${o.placedAt.toISOString()}::timestamptz`,
        notInArray(order.status, ['cancelled', 'draft']),
        eq(order.isTest, false),
      ),
    )
  return r?.n ?? 0
}

export type Match = {
  affiliate: AffiliateRow
  source: 'link' | 'coupon' | 'lifetime'
  /** The store's settings with the affiliate's program rules on top. */
  settings: AffiliateSettings
  programId: string
}

/**
 * Coupon first (the shopper typed it), then the referral link inside the cookie window, then
 * lifetime: the customer's first referred order binds them to that affiliate for as long as
 * the affiliate's program says (`scope`, `lifetimeDays`). `uncredited` also binds by a COD order
 * still on its way, which has no commission yet (`stillBound` checks it at delivery).
 */
export async function matchAffiliate(
  tx: StoreTx,
  storeId: string,
  o: OrderRow,
  settings: StoreAffiliateSettings,
  opts: { uncredited?: boolean } = {},
): Promise<Match | null> {
  const found = await matchedAffiliate(tx, storeId, o, settings, opts.uncredited ?? false)
  if (!found) return null
  const program = await programOf(tx, storeId, found.affiliate)
  return {
    ...found,
    settings: withProgramRules(settings, program.rules),
    programId: program.id,
  }
}

/** The first order that referred this customer (self-referrals aside), and for whom. */
async function firstReferral(tx: StoreTx, customerId: string) {
  const [first] = await tx
    .select({
      affiliateId: affiliateCommission.affiliateId,
      placedAt: affiliateCommission.placedAt,
    })
    .from(affiliateCommission)
    .where(
      and(
        eq(affiliateCommission.customerId, customerId),
        or(
          isNull(affiliateCommission.reversedReason),
          ne(affiliateCommission.reversedReason, 'self_referral'),
        ),
      ),
    )
    .orderBy(asc(affiliateCommission.placedAt))
    .limit(1)
  return first ?? null
}

/** The customer's first referred COD order still on its way, by the terms kept for it. */
async function firstUncredited(tx: StoreTx, customerId: string, o: OrderRow) {
  const [first] = await tx
    .select({ affiliateId: affiliateOrderTerms.affiliateId, placedAt: order.placedAt })
    .from(affiliateOrderTerms)
    .innerJoin(order, eq(order.id, affiliateOrderTerms.orderId))
    .where(
      and(
        eq(order.customerId, customerId),
        isNotNull(affiliateOrderTerms.affiliateId),
        ne(order.id, o.id),
        ne(order.status, 'cancelled'),
        sql`${order.placedAt} < ${o.placedAt.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(order.placedAt))
    .limit(1)
  return first?.affiliateId ? { affiliateId: first.affiliateId, placedAt: first.placedAt } : null
}

/** Whether an earned order binds the order's customer to this affiliate. */
export async function stillBound(
  tx: StoreTx,
  o: Pick<OrderRow, 'customerId'>,
  affiliateId: string,
): Promise<boolean> {
  const first = o.customerId ? await firstReferral(tx, o.customerId) : null
  return first?.affiliateId === affiliateId
}

async function matchedAffiliate(
  tx: StoreTx,
  storeId: string,
  o: OrderRow,
  settings: StoreAffiliateSettings,
  uncredited: boolean,
): Promise<Pick<Match, 'affiliate' | 'source'> | null> {
  if (o.discountCode) {
    const a = await approvedAffiliateBy(tx, storeId, couponCodeWas(o.discountCode, o.placedAt))
    if (a) return { affiliate: a, source: 'coupon' }
  }
  const ref = o.attribution?.ref
  if (ref && o.attribution?.at) {
    const touched = new Date(o.attribution.at)
    if (withinCookieWindow(touched, o.placedAt, settings.cookieDays)) {
      // A retired link code still earns: old posts keep paying.
      const a = await approvedAffiliateBy(tx, storeId, linkCodeIs(ref))
      if (a) return { affiliate: a, source: 'link' }
    }
  }
  if (o.customerId) {
    const first =
      (await firstReferral(tx, o.customerId)) ??
      (uncredited ? await firstUncredited(tx, o.customerId, o) : null)
    const a = first
      ? await approvedAffiliateBy(tx, storeId, eq(affiliate.id, first.affiliateId))
      : null
    if (first && a) {
      const { rules } = await programOf(tx, storeId, a)
      if (
        rules.scope === 'lifetime' &&
        withinLifetime(first.placedAt, o.placedAt, rules.lifetimeDays)
      ) {
        return { affiliate: a, source: 'lifetime' }
      }
    }
  }
  return null
}
