import 'server-only'

import {
  exchangeState,
  type OrderReturnState,
  type ShopperRequest,
  type StoreContext,
  shopperRequests,
  warrantyState,
} from '@commerce/core'

export type OrderAftercare = {
  exchangeClosesAt: Date | null
  covered: { title: string; endsAt: Date }[]
  requests: ShopperRequest[]
}

/**
 * What the order page needs for exchanges and warranty claims; null when the shop takes neither
 * and the order has none, and then the page is the plain returns one (and reads nothing extra).
 */
export async function orderAftercare(
  ctx: StoreContext,
  orderId: string,
  returns: OrderReturnState,
): Promise<OrderAftercare | null> {
  const { exchanges, warranty } = returns.policy
  const has = returns.returns.some((r) => r.kind === 'exchange' || r.kind === 'warranty')
  if (!exchanges && !warranty.enabled && !has) return null
  const swap = exchanges ? await exchangeState(ctx, orderId) : null
  const cover = warranty.enabled ? await warrantyState(ctx, orderId) : null
  return {
    exchangeClosesAt: swap?.open ? swap.closesAt : null,
    covered: cover?.open
      ? cover.lines.flatMap((l) =>
          l.covered && l.claimable > 0 && l.endsAt ? [{ title: l.title, endsAt: l.endsAt }] : [],
        )
      : [],
    requests: has ? await shopperRequests(ctx, orderId) : [],
  }
}
