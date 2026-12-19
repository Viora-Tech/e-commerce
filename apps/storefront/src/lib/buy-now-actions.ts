'use server'

import 'server-only'

import { type BuyNowResult, openBuyNow } from './buy-now'
import { requestStoreId } from './request-store'

/** Buy it now, and the EMI sheet's "Buy with this plan" (`pay`), for one variant. */
export async function buyNowAction(
  variantId: string,
  quantity: number,
  pay?: string | null,
): Promise<BuyNowResult> {
  return openBuyNow(await requestStoreId(), [{ variantId, quantity }], pay)
}
