import 'server-only'

import {
  type ExchangeState,
  exchangeState,
  type OrderReturnState,
  type ShopperRequest,
  type StoreContext,
  shopperRequests,
  warrantyState,
} from '@commerce/core'

export type OrderAftercare = {
  /** The exchange window and why it is shut; null when exchanges are off. */
  exchange: Pick<ExchangeState, 'why' | 'closesAt'> | null
  /** Each item's cover; null when warranty claims are off. */
  cover: {
    open: boolean
    lines: { endsAt: Date | null; covered: boolean; claimable: number }[]
  } | null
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
    exchange: swap && { why: swap.why, closesAt: swap.closesAt },
    cover: cover && {
      open: cover.open,
      lines: cover.lines.map((l) => ({
        endsAt: l.endsAt,
        covered: l.covered,
        claimable: l.claimable,
      })),
    },
    requests: has ? await shopperRequests(ctx, orderId) : [],
  }
}
