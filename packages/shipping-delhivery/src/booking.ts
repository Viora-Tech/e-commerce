/**
 * Delhivery's create endpoint (`/api/cmu/create.json`): the forward-shipment and reverse-pickup
 * payloads built from our neutral input, and its answer read back (the booked waybill, or
 * Delhivery's own words for a refusal). The adapter (delhivery.ts) makes the call.
 */

import type { CreateShipmentInput, ReturnPickupInput } from '@commerce/shipping'

/** The account fields every payload carries. */
export type DelhiveryBookingAccount = { clientName: string; pickupLocationName: string }

export type WaybillResponse = string | { waybill?: string; response?: string }

export type CreateResponse = {
  success?: boolean
  rmk?: string
  error?: string | boolean
  packages?: Array<{
    waybill?: string
    status?: string
    error?: string | boolean
    remarks?: string[] | string
  }>
}

/**
 * The waybill Delhivery booked, or null when it refused. A package counts only with
 * `status: "Success"` and its own waybill: a "Fail" (an embargoed PIN) comes back with a blank
 * waybill, and reading anything else as booked saved a "Label created" shipment on a waybill
 * Delhivery never used (order #2503, twice). The waybill reserved before the call is never used
 * in its place.
 */
export function delhiveryBookedWaybill(result: CreateResponse): string | null {
  const packages = Array.isArray(result.packages) ? result.packages : []
  const own = packages[0]?.waybill
  if (result.success === false || typeof own !== 'string') return null
  const booked = packages.every(
    (p) =>
      typeof p.status === 'string' &&
      p.status.trim().toLowerCase() === 'success' &&
      typeof p.waybill === 'string' &&
      p.waybill.trim() !== '',
  )
  return booked ? own.trim() : null
}

/** Delhivery's own words for a refused booking: each package's error and remarks, then `rmk`. */
export function delhiveryRefusal(result: CreateResponse): string {
  const packages = Array.isArray(result.packages) ? result.packages : []
  const words = [
    ...packages.flatMap((p) => [
      p.error,
      ...(Array.isArray(p.remarks) ? p.remarks : [p.remarks]),
      p.status && p.status.trim().toLowerCase() !== 'success' && !p.error && !p.remarks
        ? `status ${p.status}`
        : undefined,
    ]),
    result.rmk,
    result.error,
  ]
    // `error` is sometimes the boolean `true`; only text explains anything.
    .filter((d): d is string => typeof d === 'string' && d.trim() !== '')
    .map((d) => d.trim())
  const detail = [...new Set(words)].join(' | ')
  if (detail) return detail
  return packages.length === 0 ? 'no package in the answer' : 'no waybill in the answer'
}

/** The exact JSON Delhivery's create endpoint wants, built from our neutral input. */
export function delhiveryShipmentPayload(
  account: DelhiveryBookingAccount,
  input: CreateShipmentInput,
  waybill: string,
) {
  const rupees = (paise: number) => (paise / 100).toFixed(2)
  const address = (a: CreateShipmentInput['to']) => [a.line1, a.line2].filter(Boolean).join(', ')
  return {
    shipments: [
      {
        name: input.to.name,
        add: address(input.to),
        pin: input.to.pincode,
        city: input.to.city,
        state: input.to.state,
        country: input.to.country || 'IN',
        phone: input.to.phone,
        order: String(input.orderNumber),
        payment_mode: input.paymentMode === 'cod' ? 'COD' : 'Prepaid',
        // The mode picked in the rate table; absent, the account's default applies.
        ...(input.serviceId === 'S' || input.serviceId === 'E'
          ? { shipping_mode: input.serviceId === 'E' ? 'Express' : 'Surface' }
          : {}),
        cod_amount: input.paymentMode === 'cod' ? rupees(input.codAmountPaise) : '0',
        weight: input.weightGrams,
        // The box (cm). Without it Delhivery bills dead weight now and charges a weight
        // difference later when its scan measures the box.
        ...(input.dimensionsCm
          ? {
              shipment_length: input.dimensionsCm.length,
              shipment_width: input.dimensionsCm.width,
              shipment_height: input.dimensionsCm.height,
            }
          : {}),
        quantity: input.lines.reduce((n, l) => n + l.quantity, 0),
        // The invoice value Delhivery prints on the label; without it the label says Rs 0.
        total_amount: rupees(input.valuePaise),
        commodity_value: rupees(input.valuePaise),
        products_desc: input.lines
          .map((l) => `${l.title} x${l.quantity}`)
          .join(', ')
          .slice(0, 250),
        pickup_location: input.pickupLocationName || account.pickupLocationName,
        waybill,
        return_name: input.from.name,
        return_add: address(input.from),
        return_pin: input.from.pincode,
        return_city: input.from.city,
        return_state: input.from.state,
        return_country: input.from.country || 'IN',
        return_phone: input.from.phone,
        seller_name: account.clientName,
      },
    ],
    pickup_location: { name: input.pickupLocationName || account.pickupLocationName },
  }
}

/**
 * Reverse pickup payload. Same create endpoint as a forward shipment
 * (`/api/cmu/create.json`), with `payment_mode: "Pickup"`: Delhivery's
 * order-creation reference says payment_mode is "COD or Pre-paid when the
 * order is created for forwarding shipment else Pickup if it is created for
 * reverse flow" (https://delhivery-express-api-doc.readme.io/reference/order-creation-api).
 * In the reverse flow the consignee fields are where the courier collects
 * (the shopper), and the `return_*` keys are where it is delivered (our
 * warehouse); "if you are not passing the return keys then shipment will be
 * delivered to the warehouse address".
 */
export function delhiveryReturnPayload(
  account: DelhiveryBookingAccount,
  input: ReturnPickupInput,
  waybill: string,
) {
  const rupees = (paise: number) => (paise / 100).toFixed(2)
  const address = (a: ReturnPickupInput['from']) => [a.line1, a.line2].filter(Boolean).join(', ')
  return {
    shipments: [
      {
        name: input.from.name,
        add: address(input.from),
        pin: input.from.pincode,
        city: input.from.city,
        state: input.from.state,
        country: input.from.country || 'IN',
        phone: input.from.phone,
        order: input.reference,
        payment_mode: 'Pickup',
        cod_amount: '0',
        weight: input.weightGrams,
        quantity: input.lines.reduce((n, l) => n + l.quantity, 0),
        // The invoice value Delhivery prints on the label; without it the label says Rs 0.
        total_amount: rupees(input.valuePaise),
        commodity_value: rupees(input.valuePaise),
        products_desc: input.lines
          .map((l) => `${l.title} x${l.quantity}`)
          .join(', ')
          .slice(0, 250),
        pickup_location: account.pickupLocationName,
        waybill,
        return_name: input.to.name,
        return_add: address(input.to),
        return_pin: input.to.pincode,
        return_city: input.to.city,
        return_state: input.to.state,
        return_country: input.to.country || 'IN',
        return_phone: input.to.phone,
        seller_name: account.clientName,
      },
    ],
    pickup_location: { name: account.pickupLocationName },
  }
}
