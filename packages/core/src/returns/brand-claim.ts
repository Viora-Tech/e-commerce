/** SOURCE OF TRUTH: the shop's claim to the brand — WHAT: note that a faulty item was claimed from its brand, what was asked, their claim number and their answer; the list of claims still waiting / WHY: the brand's credit lowers what a free replacement cost the shop: an approved credit goes onto the replacement link, so the two orders' one profit includes it (order/replacement-profit.ts). Koomerce never writes to the brand, and the customer never sees any of it */
import {
  brandClaim,
  order,
  orderLine,
  product,
  returnRequest,
  returnRequestLine,
  variant,
} from '@commerce/db'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { ReplacementNotAllowed, updateReplacement } from '../order/replacement'
import { replacementBefore } from '../order/replacement-links'
import { BRAND_CREDIT_METHODS, returnLabel } from './policy'
import { lockReturn, ReturnNotAllowed, type ReturnRow } from './service'

const paise = z.number().int().min(0).max(1_000_000_000)

export const SendBrandClaimSchema = z.object({
  id: z.uuid(),
  brand: z.string().trim().min(1).max(200),
  askedPaise: paise,
  claimNumber: z.string().trim().max(120).nullish(),
})
export const AnswerBrandClaimSchema = z
  .object({
    id: z.uuid(),
    approved: z.boolean(),
    creditPaise: paise.nullish(),
    creditMethod: z.enum(BRAND_CREDIT_METHODS).nullish(),
    claimNumber: z.string().trim().max(120).nullish(),
    reason: z.string().trim().max(500).nullish(),
  })
  .refine((v) => !v.approved || (v.creditPaise ?? null) !== null, {
    message: 'Enter the credit they give',
    path: ['creditPaise'],
  })

async function claimOf(ctx: StoreContext, returnId: string) {
  const [row] = await ctx.tx
    .select()
    .from(brandClaim)
    .where(and(eq(brandClaim.returnRequestId, returnId), eq(brandClaim.storeId, ctx.storeId)))
  return row ?? null
}

/** Marked as sent to the brand, or its details changed. The first date it was sent is kept. */
export async function sendBrandClaim(ctx: StoreContext, raw: z.input<typeof SendBrandClaimSchema>) {
  const input = SendBrandClaimSchema.parse(raw)
  const r = await lockReturn(ctx, input.id)
  if (r.kind !== 'warranty')
    throw new ReturnNotAllowed('This is not a warranty claim.', ctx.storeId)
  const values = {
    brand: input.brand,
    askedPaise: input.askedPaise,
    claimNumber: input.claimNumber || null,
    updatedAt: new Date(),
  }
  const [row] = await ctx.tx
    .insert(brandClaim)
    .values({ storeId: ctx.storeId, returnRequestId: r.id, ...values })
    .onConflictDoUpdate({ target: brandClaim.returnRequestId, set: values })
    .returning()
  return row ?? null
}

/** The brand's answer; also used to correct it later. */
export async function answerBrandClaim(
  ctx: StoreContext,
  raw: z.input<typeof AnswerBrandClaimSchema>,
  by: string,
) {
  const input = AnswerBrandClaimSchema.parse(raw)
  const r = await lockReturn(ctx, input.id)
  const claim = await claimOf(ctx, r.id)
  if (!claim) throw new ReturnNotAllowed('Mark it as sent to the brand first.', ctx.storeId)
  const credit = input.approved ? (input.creditPaise ?? 0) : null
  const [row] = await ctx.tx
    .update(brandClaim)
    .set({
      status: input.approved ? 'approved' : 'declined',
      creditPaise: credit,
      creditMethod: input.approved ? (input.creditMethod ?? 'other') : null,
      declineReason: input.approved ? null : input.reason || null,
      claimNumber: input.claimNumber || claim.claimNumber,
      answeredAt: claim.answeredAt ?? new Date(),
      updatedAt: new Date(),
    })
    .where(eq(brandClaim.id, claim.id))
    .returning()
  await creditOntoProfit(ctx, r, credit, by)
  return row ?? null
}

/** "Ask again": waiting from today, the old answer gone. */
export async function askBrandAgain(ctx: StoreContext, id: string, by: string) {
  const r = await lockReturn(ctx, id)
  const claim = await claimOf(ctx, r.id)
  if (!claim) throw new ReturnNotAllowed('Mark it as sent to the brand first.', ctx.storeId)
  const now = new Date()
  const [row] = await ctx.tx
    .update(brandClaim)
    .set({
      status: 'waiting',
      sentAt: now,
      answeredAt: null,
      creditPaise: null,
      creditMethod: null,
      declineReason: null,
      updatedAt: now,
    })
    .where(eq(brandClaim.id, claim.id))
    .returning()
  await creditOntoProfit(ctx, r, null, by)
  return row ?? null
}

/** The credit onto the saved link between the old and the new order, when there is one. */
async function creditOntoProfit(
  ctx: StoreContext,
  r: ReturnRow,
  creditPaise: number | null,
  by: string,
) {
  if (!r.exchangeOrderId) return
  const link = await replacementBefore(ctx, r.exchangeOrderId)
  if (link?.source !== 'saved' || link.supplierCreditPaise === creditPaise) return
  try {
    await updateReplacement(
      ctx,
      {
        orderId: link.orderId,
        reason: link.reason,
        supplierCreditPaise: creditPaise,
        itemState: link.itemState,
        itemReceivedOn: link.itemReceivedOn,
      },
      by,
    )
  } catch (err) {
    if (!(err instanceof ReplacementNotAllowed)) throw err
  }
}

/** What the claim's card shows, with the orders an approved credit was added to. */
export async function brandClaimView(
  ctx: StoreContext,
  r: Pick<ReturnRow, 'id' | 'exchangeOrderId'>,
) {
  const claim = await claimOf(ctx, r.id)
  if (!claim) return null
  const link = r.exchangeOrderId ? await replacementBefore(ctx, r.exchangeOrderId) : null
  const numbers =
    link?.source === 'saved' && link.supplierCreditPaise !== null
      ? await ctx.tx
          .select({ number: order.number })
          .from(order)
          .where(sql`${order.id} in (${link.orderId}, ${link.replacesOrderId})`)
          .orderBy(asc(order.number))
      : []
  return { ...claim, profitOrders: numbers.map((n) => n.number) }
}

/** What the faulty item cost the shop: at the sale, else its cost now. Null when neither is set. */
export async function claimItemCost(ctx: StoreContext, returnId: string): Promise<number | null> {
  const [row] = await ctx.tx
    .select({ sold: orderLine.costAtSalePaise, now: variant.costPaise })
    .from(returnRequestLine)
    .innerJoin(orderLine, eq(orderLine.id, returnRequestLine.orderLineId))
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(returnRequestLine.returnRequestId, returnId))
    .limit(1)
  return row?.sold ?? row?.now ?? null
}

/** Claims a brand has not answered, the longest wait first. */
export async function waitingBrandClaims(ctx: StoreContext) {
  const rows = await ctx.tx
    .select({
      id: returnRequest.id,
      number: returnRequest.number,
      orderId: order.id,
      orderNumber: order.number,
      item: orderLine.title,
      variantTitle: orderLine.variantTitle,
      serialNumber: returnRequest.serialNumber,
      vendor: product.vendor,
      brand: brandClaim.brand,
      sentAt: brandClaim.sentAt,
      askedPaise: brandClaim.askedPaise,
      claimNumber: brandClaim.claimNumber,
    })
    .from(brandClaim)
    .innerJoin(returnRequest, eq(returnRequest.id, brandClaim.returnRequestId))
    .innerJoin(order, eq(order.id, returnRequest.orderId))
    .innerJoin(returnRequestLine, eq(returnRequestLine.returnRequestId, returnRequest.id))
    .innerJoin(orderLine, eq(orderLine.id, returnRequestLine.orderLineId))
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .where(and(eq(brandClaim.storeId, ctx.storeId), eq(brandClaim.status, 'waiting')))
    .orderBy(asc(brandClaim.sentAt))
  return rows.map((r) => ({ ...r, label: returnLabel(r.number) }))
}

export async function waitingBrandClaimCount(ctx: StoreContext): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: count() })
    .from(brandClaim)
    .where(and(eq(brandClaim.storeId, ctx.storeId), eq(brandClaim.status, 'waiting')))
  return Number(row?.n ?? 0)
}
