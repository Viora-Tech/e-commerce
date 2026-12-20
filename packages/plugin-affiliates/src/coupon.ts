/** SOURCE OF TRUTH: an affiliate's personal code in the discount engine — WHAT: making it once, and keeping it on or off with its program's code switch / WHY: switching codes off must stop the codes already out, and switching them on must reach the affiliates already approved */
import { normaliseCode } from '@commerce/core'
import { discount, type StoreTx } from '@commerce/db'
import { and, eq, isNull, type SQL } from 'drizzle-orm'
import { affiliate, affiliateCode } from './schema'
import { couponDiscountFields, type ProgramRules } from './settings'

type AffiliateRow = typeof affiliate.$inferSelect

/** Notes a code in the affiliate's history; recording one twice is a no-op. */
export async function recordCode(
  tx: StoreTx,
  storeId: string,
  affiliateId: string,
  kind: 'link' | 'coupon',
  code: string,
  discountId: string | null = null,
): Promise<void> {
  await tx
    .insert(affiliateCode)
    .values({ storeId, affiliateId, kind, code, discountId })
    .onConflictDoNothing()
}

/** The affiliate's personal code in the discount engine; made once, never twice. */
export async function ensureCoupon(
  tx: StoreTx,
  storeId: string,
  row: AffiliateRow,
  coupon: ProgramRules['coupon'],
): Promise<AffiliateRow> {
  if (!coupon.enabled || row.discountId) return row
  let code = normaliseCode(row.code)
  for (let n = 2; n < 50; n++) {
    const [clash] = await tx
      .select({ id: discount.id })
      .from(discount)
      .where(eq(discount.code, code))
    if (!clash) break
    code = normaliseCode(`${row.code}${n}`)
  }
  const [made] = await tx
    .insert(discount)
    .values({
      storeId,
      title: `Affiliate: ${row.name || row.code}`.slice(0, 120),
      kind: 'code',
      code,
      // Whole order, or the products / collections the program chose (same targeting as the
      // Discounts app's "Amount off products").
      ...couponDiscountFields(coupon),
      status: 'active',
    })
    .returning({ id: discount.id })
  if (!made) return row
  await recordCode(tx, storeId, row.id, 'coupon', code, made.id)
  const [next] = await tx
    .update(affiliate)
    .set({ discountId: made.id, couponCode: code, updatedAt: new Date() })
    .where(eq(affiliate.id, row.id))
    .returning()
  return next ?? row
}

/**
 * Off: the code stops working and is no longer shown; the discount is kept, so switching on
 * brings the same code back. Orders that used it still earn (`affiliate_code` remembers it).
 */
async function switchOff(tx: StoreTx, row: AffiliateRow): Promise<AffiliateRow> {
  if (!row.discountId) return row
  await tx
    .update(discount)
    .set({ status: 'disabled', updatedAt: new Date() })
    .where(eq(discount.id, row.discountId))
  const [next] = await tx
    .update(affiliate)
    .set({ couponCode: null, updatedAt: new Date() })
    .where(eq(affiliate.id, row.id))
    .returning()
  return next ?? row
}

/** On: their earlier code works again at the program's discount, or a first one is made. */
export async function switchCouponOn(
  tx: StoreTx,
  storeId: string,
  row: AffiliateRow,
  coupon: ProgramRules['coupon'],
): Promise<AffiliateRow> {
  if (!row.discountId) return ensureCoupon(tx, storeId, row, coupon)
  const [kept] = await tx
    .update(discount)
    .set({ ...couponDiscountFields(coupon), status: 'active', updatedAt: new Date() })
    .where(eq(discount.id, row.discountId))
    .returning({ code: discount.code })
  // Deleted in Discounts since: make a new one.
  if (!kept) return ensureCoupon(tx, storeId, { ...row, discountId: null }, coupon)
  const [next] = await tx
    .update(affiliate)
    .set({ couponCode: kept.code, updatedAt: new Date() })
    .where(eq(affiliate.id, row.id))
    .returning()
  return next ?? row
}

/**
 * Puts one affiliate's code in step with their program's switch. Only an approved affiliate
 * without a working code gets one: a code the merchant disabled in Discounts stays disabled.
 */
export async function syncCoupon(
  tx: StoreTx,
  storeId: string,
  row: AffiliateRow,
  coupon: ProgramRules['coupon'],
): Promise<AffiliateRow> {
  if (!coupon.enabled) return switchOff(tx, row)
  if (row.status !== 'approved' || row.couponCode) return row
  return switchCouponOn(tx, storeId, row, coupon)
}

/** `syncCoupon` for every affiliate of a program (`inProgram`) whose code is out of step. */
export async function syncProgramCoupons(
  tx: StoreTx,
  storeId: string,
  inProgram: SQL | undefined,
  coupon: ProgramRules['coupon'],
): Promise<void> {
  const rows = await tx
    .select()
    .from(affiliate)
    .where(
      and(
        eq(affiliate.storeId, storeId),
        inProgram,
        coupon.enabled
          ? and(eq(affiliate.status, 'approved'), isNull(affiliate.couponCode))
          : undefined,
      ),
    )
  for (const row of rows) {
    if (!coupon.enabled && !row.couponCode) continue
    await syncCoupon(tx, storeId, row, coupon)
  }
}
