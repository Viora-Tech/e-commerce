import 'server-only'
import { type CartView, toShippingPolicy } from '@commerce/core'
import { customerAddress, type StoreTx } from '@commerce/db'
import { computeDeliveryEstimate, formatShortDate } from '@commerce/shipping'
import { and, eq } from 'drizzle-orm'
import { estimateForPincode, loadShippingSettings } from './shipping'

/**
 * The Cart drawer's "Get it by Fri, 3 Jan" (`delivery.enabled`): the latest day of the same
 * estimate the product page's delivery check gives. With a signed-in shopper's default address,
 * its PIN code and the courier's answer only when it is already cached; otherwise the store's
 * dispatch days and configured transit days. The drawer never calls a courier.
 */

/** The signed-in shopper's default Indian PIN code, or null. */
async function savedPincode(tx: StoreTx, customerId: string | null): Promise<string | null> {
  if (!customerId) return null
  const [row] = await tx
    .select({ pincode: customerAddress.pincode, country: customerAddress.country })
    .from(customerAddress)
    .where(and(eq(customerAddress.customerId, customerId), eq(customerAddress.isDefault, true)))
    .limit(1)
  return row && row.country === 'IN' ? row.pincode : null
}

/**
 * The latest delivery day for this cart, or null: nothing to ship, a pre-order on it (its own
 * ship date decides), a market abroad, a saved PIN code the courier does not serve, or a store
 * calendar that cannot give a date.
 */
export async function drawerDeliveryBy(
  tx: StoreTx,
  storeId: string,
  cart: CartView | null,
  customerId: string | null,
  abroad: boolean,
  now: Date = new Date(),
): Promise<{ date: string; label: string } | null> {
  const lines = cart?.status === 'open' ? cart.lines : []
  const shipped = lines.filter((l) => l.requiresShipping && !l.giftCard)
  if (abroad || shipped.length === 0 || lines.some((l) => l.preorder)) return null
  const pincode = await savedPincode(tx, customerId)
  if (pincode) {
    const e = await estimateForPincode(tx, storeId, pincode, null, { cachedOnly: true })
    if (!e.ok || !e.serviceable) return null
    return { date: e.latestDate, label: formatShortDate(e.latestDate) }
  }
  const policy = toShippingPolicy(await loadShippingSettings(tx, storeId))
  try {
    const e = computeDeliveryEstimate({
      now,
      minTransitDays: policy.defaultMinTransitDays,
      maxTransitDays: policy.defaultMaxTransitDays,
      policy,
    })
    return { date: e.latestDate, label: formatShortDate(e.latestDate) }
  } catch {
    return null
  }
}
