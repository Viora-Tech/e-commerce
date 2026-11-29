/** SOURCE OF TRUTH: Cart drawer funnel events — WHAT: writes the app's events (drawer opens, upsell views, adds by source, post-purchase adds) with the cart, the A/B version and what an add cost / WHY: the analytics page reads them; an add carries its cart so it is matched to the order the cart became, which needs no change to checkout */
import {
  type CartUpsellEventKind,
  type CartUpsellSource,
  cartUpsellEvent,
  type StoreTx,
} from '@commerce/db'
import type { DrawerArm } from './ab'

export type CartUpsellEventInput = {
  kind: CartUpsellEventKind
  source?: CartUpsellSource | null | undefined
  drawerId?: string | null | undefined
  arm?: DrawerArm | undefined
  cartId?: string | null | undefined
  orderId?: string | null | undefined
  productId?: string | null | undefined
  variantId?: string | null | undefined
  quantity?: number | undefined
  amountPaise?: number | undefined
  detail?: Record<string, unknown> | undefined
}

/** Most events one call writes (a bundle of four is the largest add). */
const MAX_EVENTS = 8

/** Write the events; returns how many were written (a repeat post-purchase add writes none). */
export async function recordCartUpsellEvents(
  tx: StoreTx,
  storeId: string,
  events: CartUpsellEventInput[],
): Promise<number> {
  const rows = events.slice(0, MAX_EVENTS).map((e) => ({
    storeId,
    kind: e.kind,
    source: e.source ?? null,
    drawerId: e.drawerId ?? null,
    arm: e.arm ?? 'a',
    cartId: e.cartId ?? null,
    orderId: e.orderId ?? null,
    productId: e.productId ?? null,
    variantId: e.variantId ?? null,
    quantity: Math.max(0, Math.round(e.quantity ?? 0)),
    amountPaise: Math.max(0, Math.round(e.amountPaise ?? 0)),
    detail: e.detail ?? null,
  }))
  if (rows.length === 0) return 0
  const written = await tx
    .insert(cartUpsellEvent)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: cartUpsellEvent.id })
  return written.length
}
