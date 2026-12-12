import type { OrderShippingSnapshot } from '@commerce/db'

/**
 * Create shipment's per-order inputs, kept pure: the shopper's checkout delivery choice read
 * from `order.shipping`, and the bulk drawer's Edit popup values merged over the batch's.
 */

/**
 * What the shopper picked at checkout: the delivery option (Delivery options app) or the zone
 * rate, what they paid for it, and the courier route it was priced on when one was saved.
 */
export type DeliveryChoice = {
  /** "Express", "Standard", or the zone rate's name. */
  name: string
  pricePaise: number
  /** "Delhivery Express"; null when no route was saved (zone rates, backup). */
  route: string | null
  providerId: string | null
  insured: boolean
}

/** The order's saved shipping (`order.shipping`) as the shopper's delivery choice. */
export function deliveryChoiceOf(
  shipping: OrderShippingSnapshot | null | undefined,
): DeliveryChoice | null {
  if (!shipping) return null
  const d = shipping.delivery
  const route = d?.route ?? null
  return {
    name: d?.optionName || shipping.rateName,
    pricePaise: shipping.pricePaise,
    route: route ? [route.carrier, route.serviceLabel].filter(Boolean).join(' ') : null,
    providerId: route?.providerId ?? null,
    insured: d?.insured ?? false,
  }
}

/** What the bulk drawer's Edit popup changed for one order (`shipments.bulkBook`'s `perOrder`). */
export type OrderBookingOverride = {
  weightGrams?: number | undefined
  dimensionsCm?: { length: number; width: number; height: number } | undefined
  paymentMode?: 'cod' | 'prepaid' | undefined
  insured?: boolean | undefined
  /** The picked row's price before insurance: the courier charge when it books that courier. */
  quotedChargePaise?: number | undefined
  /** Cash to collect when only part of the parcel ships: its share of the value, as Create
   *  shipment's partial shipment sends. Absent, the parcel's own value. */
  codAmountPaise?: number | undefined
}

/** One order's booking values: its own from the Edit popup, else the batch's. */
export function bookingFor(
  batch: Pick<OrderBookingOverride, 'weightGrams' | 'dimensionsCm' | 'insured'>,
  own: OrderBookingOverride | undefined,
): OrderBookingOverride {
  const out: OrderBookingOverride = {
    weightGrams: own?.weightGrams ?? batch.weightGrams,
    dimensionsCm: own?.dimensionsCm ?? batch.dimensionsCm,
    insured: own?.insured ?? batch.insured,
  }
  if (own?.paymentMode) out.paymentMode = own.paymentMode
  if (own?.quotedChargePaise != null) out.quotedChargePaise = own.quotedChargePaise
  if (own?.codAmountPaise != null) out.codAmountPaise = own.codAmountPaise
  return out
}

/** What a booking with the order's checkout courier pick sends, as Create shipment does when
 *  its rate table starts on the "Chosen at checkout" row. */
export type CourierPickBooking = {
  serviceId: string
  serviceLabel: string
  carrier?: string | undefined
  /** What the courier quoted at checkout, kept as the shipment's courier charge. */
  quotedChargePaise?: number | undefined
}

/**
 * The service and quoted charge of the courier the shopper picked at checkout (a "Calculated
 * by courier" rate abroad, saved at `order.shipping.courier`), when booking with that courier
 * app. Null for any other courier and for orders with no pick (every Indian order), so those
 * book as before. An Edit popup quote for the order wins over the checkout quote.
 */
export function courierPickBooking(
  shipping: Pick<OrderShippingSnapshot, 'courier'> | null | undefined,
  providerId: string,
  own?: Pick<OrderBookingOverride, 'quotedChargePaise'> | undefined,
): CourierPickBooking | null {
  const pick = shipping?.courier
  if (!pick || pick.appId !== providerId || !pick.serviceId) return null
  const quoted =
    own?.quotedChargePaise ?? (pick.courierCostPaise > 0 ? pick.courierCostPaise : undefined)
  return {
    serviceId: pick.serviceId,
    serviceLabel: pick.serviceLabel,
    ...(pick.carrier ? { carrier: pick.carrier } : {}),
    ...(quoted != null ? { quotedChargePaise: quoted } : {}),
  }
}
