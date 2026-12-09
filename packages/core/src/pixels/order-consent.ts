/** SOURCE OF TRUTH: Pixels consent for orders placed without the buyer's browser — WHAT: loads what `impliedOrderConsent` needs for an order with no tracking (the store's banner regions, the buyer's country, an earlier no from the same customer) / WHY: staff draft orders (phone and WhatsApp orders) and API orders never pass through the storefront, so they carry no banner answer; the order job and the send job must agree on whether their server Purchase may go */
import {
  address,
  cookieConsent,
  order,
  type PixelTracking,
  type StoreTx,
  store,
} from '@commerce/db'
import { and, desc, eq, isNotNull, ne, sql } from 'drizzle-orm'
import { parseCustomerPrivacySettings } from '../privacy/client'
import { impliedOrderConsent } from './client'

export type NoBrowserOrder = {
  id: string
  tracking: PixelTracking | null
  shippingAddressId: string | null
  billingAddressId: string | null
  customerId: string | null
}

/**
 * The customer said no to marketing before: their latest saved banner answer (recorded when they
 * were signed in), or the banner answer on their latest other order that carries one. A no on
 * either wins, so a shopper who declined is never sent because one record is missing.
 */
async function customerSaidNo(tx: StoreTx, o: NoBrowserOrder): Promise<boolean> {
  if (!o.customerId) return false
  const [saved] = await tx
    .select({ marketing: cookieConsent.marketing })
    .from(cookieConsent)
    .where(eq(cookieConsent.customerId, o.customerId))
    .orderBy(desc(cookieConsent.createdAt))
    .limit(1)
  if (saved && !saved.marketing) return true
  const [earlier] = await tx
    .select({ marketing: sql<string | null>`${order.tracking}->'consent'->>'marketing'` })
    .from(order)
    .where(
      and(
        eq(order.customerId, o.customerId),
        ne(order.id, o.id),
        isNotNull(sql`${order.tracking}->'consent'`),
        // Version 0: the banner asked and got no answer, which is not a no.
        sql`coalesce((${order.tracking}->'consent'->>'version')::int, 0) > 0`,
      ),
    )
    .orderBy(desc(order.placedAt))
    .limit(1)
  return earlier?.marketing === 'false'
}

/**
 * Whether an order without tracking (placed without the buyer's browser) may send its server
 * Purchase (`impliedOrderConsent`). Always false for an order with tracking: its own banner
 * answer decides (`maySendOrderPurchase`).
 */
export async function orderImpliedConsent(
  tx: StoreTx,
  storeId: string,
  o: NoBrowserOrder,
): Promise<boolean> {
  if (o.tracking) return false
  const [s] = await tx
    .select({ preferences: store.preferences })
    .from(store)
    .where(eq(store.id, storeId))
  const { bannerRegions } = parseCustomerPrivacySettings(s?.preferences)
  if (bannerRegions !== 'consent_required') return false
  const addressId = o.shippingAddressId ?? o.billingAddressId
  const [a] = addressId
    ? await tx.select({ country: address.country }).from(address).where(eq(address.id, addressId))
    : []
  return impliedOrderConsent({
    bannerRegions,
    country: a?.country,
    saidNo: await customerSaidNo(tx, o),
  })
}
