'use server'

import 'server-only'

import { quantityBreaksContent as copy } from '@commerce/blocks/quantity-breaks'
import {
  addDealExtras,
  addTierToCart,
  DealChanged,
  OutOfStock,
  TierOutOfStock,
  tierLines,
} from '@commerce/core'
import { logger } from '@commerce/observability/logging'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { type BuyNowResult, openBuyNow } from './buy-now'
import { cartRefusal, requestCartWords } from './cart-refusal'
import { discoveryVisitor } from './discovery-events'
import { addToOwnCart } from './own-cart'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/**
 * Server actions for the Quantity breaks app's tier cards. The browser sends which deal, and how
 * many of which variants; whether the deal still has that tier is read again here, and the price
 * is the cart's own (the deal's automatic discount), never the one on the card.
 */

const RequestSchema = z.object({
  dealId: z.uuid(),
  productId: z.uuid(),
  lines: z
    .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(100) }))
    .min(1)
    .max(100),
})

/** The picked gift colour and the ticked add-ons (ids only: the server prices them). */
const ExtrasSchema = z
  .object({
    giftVariantId: z.uuid().nullable(),
    addonVariantIds: z.array(z.uuid()).max(3),
  })
  .nullable()
  .optional()

type Extras = z.infer<typeof ExtrasSchema>

type Line = { variantId: string; quantity: number }

/** A refusal the shopper can act on, in words; anything else is logged. */
async function refusal(err: unknown, storeId: string): Promise<{ error: string }> {
  if (err instanceof DealChanged) return { error: copy.changed }
  if (err instanceof TierOutOfStock) {
    return { error: copy.onlyLeftOf(err.left, err.variantTitle) }
  }
  if (err instanceof OutOfStock) return { error: copy.soldOutNow }
  const error = cartRefusal(err, await requestCartWords())
  if (error) return { error }
  logger.warn('quantity break add failed', { storeId, error: err })
  return { error: copy.failed }
}

/** Add a picked tier to the shopper's cart: all its lines, or none and the reason. */
export async function addBreakAction(
  dealId: string,
  productId: string,
  lines: Line[],
  extras?: Extras,
): Promise<{ error: string } | undefined> {
  const storeId = await requestStoreId()
  const req = RequestSchema.safeParse({ dealId, productId, lines })
  const picked = ExtrasSchema.safeParse(extras)
  if (!req.success || !picked.success) return { error: copy.failed }
  try {
    const ids = req.data.lines.map((l) => l.variantId)
    const visitorId = await discoveryVisitor(storeId)
    await addToOwnCart(storeId, ids, async (ctx, cartId, marketId) => {
      await addTierToCart(ctx, cartId, await tierLines(ctx, { ...req.data, visitorId }), {
        marketId,
      })
      // The gift and add-ons go in beside the tier; the server prices them or leaves them out.
      if (picked.data) await addDealExtras(ctx, cartId, { dealId, ...picked.data })
    })
  } catch (err) {
    return refusal(err, storeId)
  }
  revalidatePath('/', 'layout')
  return undefined
}

/** Buy it now for a picked tier: a cart of its own holding its lines, gift and add-ons. */
export async function buyBreakNowAction(
  dealId: string,
  productId: string,
  lines: Line[],
  pay?: string | null,
  extras?: Extras,
): Promise<BuyNowResult> {
  const storeId = await requestStoreId()
  const req = RequestSchema.safeParse({ dealId, productId, lines })
  const picked = ExtrasSchema.safeParse(extras)
  if (!req.success || !picked.success) return { error: copy.failed }
  try {
    const visitorId = await discoveryVisitor(storeId)
    const ok = await inStore(storeId, (tx) =>
      tierLines({ storeId, tx }, { ...req.data, visitorId }),
    )
    // The gift and add-ons ride along, priced by the server exactly as Add to cart does.
    const extra = picked.data
    return await openBuyNow(storeId, ok, pay, {
      wholeTier: true,
      then: extra ? (ctx, cartId) => addDealExtras(ctx, cartId, { dealId, ...extra }) : undefined,
    })
  } catch (err) {
    return refusal(err, storeId)
  }
}
