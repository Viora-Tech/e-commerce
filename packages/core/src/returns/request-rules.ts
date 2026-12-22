/** SOURCE OF TRUTH: the shop's request rules on a shopper's return, exchange or claim — WHAT: refund or exchange not allowed for an item ("What customers can ask for"), one request per order, the unboxing video for damaged or wrong items / WHY: the account pages, the guest "Return or claim" page and the API all open requests through `requestReturn`, `requestExchange` and `requestWarranty`; one check here keeps them saying the same thing */
import { orderLine, product, returnRequest, variant } from '@commerce/db'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { type AftercareRule, aftercareRuleFor } from './aftercare-rules'
import type { ReturnPolicy } from './policy'
import { productCollectionIds, warrantyRuleRows } from './warranty-rules'

/** Why a shop rule refused a shopper's request; `message` is plain words for the shopper. */
const RETURN_RULE_CODES = [
  'RETURN_REFUND_NOT_ALLOWED',
  'RETURN_EXCHANGE_NOT_ALLOWED',
  'RETURN_ONE_PER_ORDER',
  'RETURN_VIDEO_REQUIRED',
] as const
export type ReturnRuleCode = (typeof RETURN_RULE_CODES)[number]

const MESSAGES: Record<ReturnRuleCode, string> = {
  RETURN_REFUND_NOT_ALLOWED: 'This item can not be returned for a refund.',
  RETURN_EXCHANGE_NOT_ALLOWED: 'This item can not be exchanged.',
  RETURN_ONE_PER_ORDER:
    'You already have a request on this order. Please contact the shop to add to it.',
  RETURN_VIDEO_REQUIRED: 'Please add an unboxing video showing the problem.',
}

export class ReturnRuleRefused extends CommerceError {
  override readonly code: ReturnRuleCode
  constructor(code: ReturnRuleCode, storeId?: string) {
    super(code, MESSAGES[code], { storeId })
    this.code = code
  }
}

/** Reasons that need the unboxing video when the shop asks for one. */
const VIDEO_REASONS: readonly string[] = ['damaged', 'wrong_item']

/** Whether this reason needs a video under the shop's rule. */
export const needsUnboxingVideo = (policy: Pick<ReturnPolicy, 'unboxingVideo'>, reason: string) =>
  policy.unboxingVideo && VIDEO_REASONS.includes(reason)

/** "What customers can ask for" on each of these order lines, by line id. */
export async function lineAftercareRules(
  ctx: StoreContext,
  policy: Pick<ReturnPolicy, 'warranty' | 'exchanges'>,
  orderLineIds: readonly string[],
): Promise<Map<string, AftercareRule>> {
  const out = new Map<string, AftercareRule>()
  if (orderLineIds.length === 0) return out
  const [rules, lines] = await Promise.all([
    warrantyRuleRows(ctx),
    ctx.tx
      .select({ id: orderLine.id, productId: product.id, brand: product.vendor })
      .from(orderLine)
      .innerJoin(variant, eq(variant.id, orderLine.variantId))
      .innerJoin(product, eq(product.id, variant.productId))
      .where(and(eq(orderLine.storeId, ctx.storeId), inArray(orderLine.id, [...orderLineIds]))),
  ])
  const collections = rules.some((r) => r.kind === 'collection')
    ? await productCollectionIds(
        ctx,
        lines.map((l) => l.productId),
      )
    : new Map<string, string[]>()
  for (const l of lines) {
    out.set(
      l.id,
      aftercareRuleFor(policy, rules, {
        productId: l.productId,
        brand: l.brand || null,
        collectionIds: collections.get(l.productId),
      }),
    )
  }
  return out
}

/** Returns, exchanges and claims on the order that still count (a cancelled one does not). */
async function liveRequestCount(ctx: StoreContext, orderId: string): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.orderId, orderId),
        inArray(returnRequest.kind, ['return', 'exchange', 'warranty']),
        ne(returnRequest.status, 'cancelled'),
      ),
    )
  return Number(row?.n ?? 0)
}

export type ShopperRequestCheck = {
  orderId: string
  /** `refund` covers money back and store credit; `warranty` only meets the one-per-order rule. */
  asks: 'refund' | 'exchange' | 'warranty'
  orderLineIds: readonly string[]
  reason?: string | null | undefined
  videoUrl?: string | null | undefined
}

/**
 * Refuses a shopper's request the shop's rules do not take. Call it with the order row already
 * locked (`for update`), so two requests at once can not both pass the one-per-order rule.
 * Staff requests are never checked.
 */
export async function checkShopperRequest(
  ctx: StoreContext,
  policy: ReturnPolicy,
  input: ShopperRequestCheck,
): Promise<void> {
  if (policy.onePerOrder && (await liveRequestCount(ctx, input.orderId)) > 0) {
    throw new ReturnRuleRefused('RETURN_ONE_PER_ORDER', ctx.storeId)
  }
  if (input.asks !== 'warranty') {
    const rules = await lineAftercareRules(ctx, policy, input.orderLineIds)
    for (const rule of rules.values()) {
      if (input.asks === 'refund' && !rule.refund) {
        throw new ReturnRuleRefused('RETURN_REFUND_NOT_ALLOWED', ctx.storeId)
      }
      if (input.asks === 'exchange' && !rule.exchange) {
        throw new ReturnRuleRefused('RETURN_EXCHANGE_NOT_ALLOWED', ctx.storeId)
      }
    }
  }
  if (input.reason && needsUnboxingVideo(policy, input.reason) && !isUrl(input.videoUrl)) {
    throw new ReturnRuleRefused('RETURN_VIDEO_REQUIRED', ctx.storeId)
  }
}

const isUrl = (u: string | null | undefined): boolean => !!u && /^https?:\/\//.test(u)
