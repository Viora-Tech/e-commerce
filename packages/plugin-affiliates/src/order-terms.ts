/** SOURCE OF TRUTH: the terms an order earns on — WHAT: the affiliate, rates, exclusions, tier and collections of a cash on delivery order, kept from the day it was placed, and the same read as of now for every other order / WHY: COD earns only at delivery, and a rate changed while the parcel travels must not move what the affiliate was promised; nothing shows until then */
import { collectionProduct, order, orderLine, type StoreTx, variant } from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { type CommissionLine, tierFor } from './commission'
import { type Match, matchAffiliate, stillBound } from './match'
import { affiliate, affiliateCommission, affiliateOrderTerms } from './schema'
import {
  CommissionRuleSchema,
  ProgramRulesSchema,
  type StoreAffiliateSettings,
  TierSchema,
} from './settings'

const OrderTermsSchema = ProgramRulesSchema.pick({
  commission: true,
  overrides: true,
  excludes: true,
  levels: true,
  scope: true,
}).extend({
  /** The affiliate's own rate. */
  rateOverride: CommissionRuleSchema.nullable(),
  /** The tier their approved sales had reached. */
  tier: TierSchema.nullable(),
  /** The collections each product was in, for collection rates and exclusions. */
  collections: z.record(z.string(), z.array(z.string())),
})
export type OrderTerms = z.infer<typeof OrderTermsSchema>

/** Whom an order earns for, and on what terms. */
export type Referral = Pick<Match, 'affiliate' | 'source' | 'programId'> & { terms: OrderTerms }

/**
 * The order's lines as the commission maths reads them. `collections` (stored terms) wins over
 * the collections a product is in now; a product an edit added is read as it is now.
 */
export async function commissionLines(
  tx: StoreTx,
  orderId: string,
  collections: OrderTerms['collections'] = {},
): Promise<CommissionLine[]> {
  const lines = await tx
    .select({
      productId: variant.productId,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
      gstRatePercent: orderLine.gstRatePercent,
      giftCard: orderLine.giftCard,
    })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId))
  const productIds = [...new Set(lines.map((l) => l.productId))]
  const memberships = productIds.length
    ? await tx
        .select({
          productId: collectionProduct.productId,
          collectionId: collectionProduct.collectionId,
        })
        .from(collectionProduct)
        .where(inArray(collectionProduct.productId, productIds))
    : []
  return lines.map((l) => ({
    ...l,
    collectionIds:
      collections[l.productId] ??
      memberships.filter((m) => m.productId === l.productId).map((m) => m.collectionId),
  }))
}

/** Net sales an affiliate brought that were earned (approved or paid), for tiers. */
export async function approvedSales(tx: StoreTx, affiliateId: string): Promise<number> {
  const [r] = await tx
    .select({ s: sql<number>`coalesce(sum(${affiliateCommission.basePaise}), 0)::int` })
    .from(affiliateCommission)
    .where(
      and(
        eq(affiliateCommission.affiliateId, affiliateId),
        inArray(affiliateCommission.status, ['approved', 'paid']),
      ),
    )
  return r?.s ?? 0
}

/** A matched order's terms as they stand now. */
async function termsNow(tx: StoreTx, orderId: string, m: Match): Promise<OrderTerms> {
  const { commission, overrides, excludes, levels, scope, tiers } = m.settings
  const lines = await commissionLines(tx, orderId)
  return {
    commission,
    overrides,
    excludes,
    levels,
    scope,
    rateOverride: m.affiliate.rateOverride ?? null,
    tier: tierFor(tiers, await approvedSales(tx, m.affiliate.id)),
    collections: Object.fromEntries(lines.map((l) => [l.productId, l.collectionIds])),
  }
}

/**
 * Keeps a COD order's terms, once, when it is placed (`order.placed`). With nobody to credit, or
 * the program closed, it keeps that too. Nothing else is written or announced: the commission is
 * recorded at delivery.
 */
export async function keepOrderTerms(
  tx: StoreTx,
  storeId: string,
  orderId: string,
  settings: StoreAffiliateSettings,
): Promise<void> {
  const [o] = await tx.select().from(order).where(eq(order.id, orderId))
  if (o?.paymentMethod !== 'cod' || o.isTest || o.importedFrom) return
  const m = settings.active
    ? await matchAffiliate(tx, storeId, o, settings, { uncredited: true })
    : null
  await tx
    .insert(affiliateOrderTerms)
    .values({
      storeId,
      orderId,
      affiliateId: m?.affiliate.id ?? null,
      programId: m?.programId ?? null,
      source: m?.source ?? null,
      terms: m ? await termsNow(tx, orderId, m) : null,
    })
    .onConflictDoNothing()
}

/** The terms kept when a COD order was placed; null for any other order and for older ones. */
export async function keptOrderTerms(tx: StoreTx, orderId: string) {
  const [row] = await tx
    .select()
    .from(affiliateOrderTerms)
    .where(eq(affiliateOrderTerms.orderId, orderId))
  if (!row) return null
  return { ...row, terms: row.terms ? OrderTermsSchema.parse(row.terms) : null }
}

/**
 * Whom the order earns for: by the terms kept when it was placed, else matched now. An affiliate
 * suspended since earns nothing, and the order does not pass to another one.
 */
export async function referralOf(
  tx: StoreTx,
  storeId: string,
  o: typeof order.$inferSelect,
  settings: StoreAffiliateSettings,
): Promise<Referral | null> {
  const kept = await keptOrderTerms(tx, o.id)
  if (!kept) {
    const m = settings.active ? await matchAffiliate(tx, storeId, o, settings) : null
    return m ? { ...m, terms: await termsNow(tx, o.id, m) } : null
  }
  const { affiliateId, programId, source, terms } = kept
  if (!affiliateId || !programId || !source || !terms) return null
  const [a] = await tx
    .select()
    .from(affiliate)
    .where(and(eq(affiliate.id, affiliateId), eq(affiliate.status, 'approved')))
  if (!a) return null
  // A repeat buyer's first order may have been on its way too: it has to have earned by now.
  if (source === 'lifetime' && !(await stillBound(tx, o, a.id))) return null
  return { affiliate: a, programId, source, terms }
}
