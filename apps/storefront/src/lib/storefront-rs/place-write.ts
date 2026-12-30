import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  checkCheckoutPincode,
  findPlacedForCart,
  type PlacedAndPaid,
  type PlaceOrderInput,
  type PlaceOrderResult,
  payPlacedOrder,
  placeOrderAndPay,
} from '@commerce/core'
import { headers } from 'next/headers'
import { db } from '../db'
import { planInputOf } from './place-compare'
import { askRustPlace, placeWithRust, type RustPlaced } from './place-rule'
import { logRow } from './place-shadow'
import { rustEnv } from './state'

/*
 * Orders placed by the Rust storefront (docs/actions-plan.md item 3): with `STOREFRONT_RS_PLACE=1`
 * (and `STOREFRONT_RS_URL`) checkout asks Rust to write the order and keeps the Next storefront as
 * the backup only while Rust certainly wrote nothing (the rule: place-rule.ts). Off (the default),
 * checkout runs `placeOrderAndPay` exactly as before.
 *
 * Rust writes what `placeOrder` writes; the gateway attempt is still started here after the commit
 * (`payPlacedOrder`), as `placeOrderAndPay` does: Rust never calls a gateway.
 */

/** `STOREFRONT_RS_PLACE=1` with a Rust server configured. */
export function placeWriteOn(): boolean {
  return process.env.STOREFRONT_RS_PLACE?.trim() === '1' && !!rustEnv().url
}

/** Never lets the log fail an order. */
async function safeLog(path: string, reason: string): Promise<void> {
  await logRow(path, reason).catch((err: unknown) =>
    console.warn('[rust] place log failed', err instanceof Error ? err.message : err),
  )
}

/** Rust's body: placeOrder's JSON input, the checkout's PIN code checked by TS first. */
function rustBody(input: PlaceOrderInput): Record<string, unknown> {
  return {
    ...planInputOf(input),
    deliveryEstimates: input.deliveryEstimates ?? null,
  }
}

/** checkoutAction's `placeOrderAndPay`, through Rust when `STOREFRONT_RS_PLACE=1`. */
export async function placeOrderMaybeRust(
  storeId: string,
  input: PlaceOrderInput,
): Promise<PlacedAndPaid> {
  const placeInTs = () => placeOrderAndPay(db(), storeId, input)
  if (!placeWriteOn()) return placeInTs()
  // The PIN code / state check reads the India Post directory file, which only Node has: TS runs
  // it first; a refusal goes to TS's own placeOrder, which refuses the same way.
  let checked = input
  if (input.checkout) {
    try {
      checked = { ...input, checkout: await checkCheckoutPincode(storeId, input.checkout) }
    } catch {
      await safeLog('place', 'handback:pincode check')
      return placeInTs()
    }
  }
  const h = await headers()
  const { url } = rustEnv()
  return placeWithRust<PlacedAndPaid>({
    askRust: () =>
      askRustPlace({
        url: url as string,
        secret: settingsSecret(),
        storeId,
        host: h.get('host') ?? '',
        headers: new Headers(h),
        body: rustBody(checked),
      }),
    placeInTs,
    payPlaced: (placed: RustPlaced) =>
      payPlacedOrder(db(), storeId, input, placed as unknown as PlaceOrderResult),
    findPlaced: async () => {
      const found = await findPlacedForCart(db(), storeId, input.cartId)
      // This request placed it (Rust did, then went quiet): announce it as a new order.
      return found ? ({ ...found, replayed: false } as unknown as RustPlaced) : null
    },
    log: safeLog,
  })
}
