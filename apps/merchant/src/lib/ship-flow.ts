/** SOURCE OF TRUTH: the app's Create shipment choices
 * WHAT:  The package form, the question to the couriers, the courier list's order and prices with
 *        insurance, the starting pick, and the booking that is sent. Pure, no React, no network.
 * WHY:   The same rules as the admin's page (apps/admin/src/components/shipments/create-shipment:
 *        flow-state, quote-ask, insured-rows), so both book the same courier at the same price.
 * WHERE: app/ship/[id].tsx and its components.
 */
import { assignBadges } from '@commerce/core/courier-badges'
import { parseRupees } from '@commerce/money'
import type {
  BookInput,
  CourierRow,
  DraftOrder,
  DraftParcel,
  ParcelQuote,
  QuoteParcel,
  ShipmentDraft,
} from './shipment-types'

export const CUSTOM_BOX = 'custom'
/** The size the products themselves agree on. */
export const PRODUCT_BOX = 'product'

export type PackageForm = {
  boxId: string
  weightGrams: string
  length: string
  width: string
  height: string
  /** Rupees, as typed; empty on a prepaid order. */
  codAmount: string
}

export type ParsedPackage = {
  weightGrams: number
  dimensionsCm: { length: number; width: number; height: number } | undefined
  codAmountPaise: number | undefined
}

type Boxes = ShipmentDraft['boxes']

const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))

/** The parcels this page can book: a pre-order parcel still on hold waits for its stock. */
export function openParcels(order: DraftOrder): DraftParcel[] {
  return order.parcels.filter((p) => p.status !== 'on_hold')
}

/** Items of a parcel that are not on the shelf yet: booking sends the whole parcel anyway. */
export function notInStock(parcel: DraftParcel): string[] {
  return parcel.lines
    .filter((l) => l.availability.preorder !== null || l.availability.inStock < l.quantity)
    .map((l) => l.title)
}

/** The form pre-filled from the parcel: its weight, its box and, on COD, its value to collect. */
export function packageFor(
  order: DraftOrder,
  parcel: DraftParcel,
  draft: ShipmentDraft,
): PackageForm {
  const boxId = parcel.dimensionsCm ? PRODUCT_BOX : (draft.defaultBoxId ?? CUSTOM_BOX)
  const form: PackageForm = {
    boxId,
    weightGrams: text(parcel.weightGrams),
    length: '',
    width: '',
    height: '',
    codAmount: order.paymentMode === 'cod' ? text(parcel.valuePaise / 100) : '',
  }
  return withBox(form, boxId, parcel, draft.boxes)
}

/** Picking a box fills its size; "Own size" keeps what is there to be typed over. */
export function withBox(
  form: PackageForm,
  boxId: string,
  parcel: DraftParcel,
  boxes: Boxes,
): PackageForm {
  const box = boxes.find((b) => b.id === boxId)
  const dims = box
    ? { length: box.lengthCm, width: box.widthCm, height: box.heightCm }
    : boxId === PRODUCT_BOX
      ? parcel.dimensionsCm
      : null
  if (!dims) return { ...form, boxId }
  return {
    ...form,
    boxId,
    length: text(dims.length),
    width: text(dims.width),
    height: text(dims.height),
  }
}

const number = (s: string): number | null => {
  const n = Number(s)
  return s.trim() !== '' && Number.isFinite(n) ? n : null
}

/**
 * The form as numbers, or null while something is missing, half typed or below what the server
 * takes (1 g, 1 cm a side). A box size may be left out altogether, but not in part.
 */
export function parsePackage(form: PackageForm, cod: boolean): ParsedPackage | null {
  const weight = number(form.weightGrams)
  if (weight === null || Math.round(weight) < 1) return null
  const sizes = [form.length, form.width, form.height]
  let dimensionsCm: ParsedPackage['dimensionsCm']
  if (sizes.some((s) => s.trim() !== '')) {
    const [length, width, height] = sizes.map(number)
    if (!length || !width || !height || Math.min(length, width, height) < 1) return null
    dimensionsCm = { length, width, height }
  }
  let codAmountPaise: number | undefined
  if (cod) {
    const paise = parseRupees(form.codAmount)
    if (paise === null || paise <= 0) return null
    codAmountPaise = paise
  }
  return { weightGrams: Math.round(weight), dimensionsCm, codAmountPaise }
}

/** The question to the couriers for this parcel. The COD amount does not change their prices. */
export function quoteParcel(
  order: DraftOrder,
  parcel: DraftParcel,
  parsed: ParsedPackage,
): QuoteParcel {
  return {
    orderId: order.orderId,
    fulfillmentOrderId: parcel.id,
    pickupLocationId: parcel.pickupLocationId,
    weightGrams: parsed.weightGrams,
    dimensionsCm: parsed.dimensionsCm,
    paymentMode: order.paymentMode,
    declaredValuePaise: parcel.valuePaise,
  }
}

/** Can be booked from the phone: no problem, and no counter receipt number to type in. */
export function isBookable(row: CourierRow): boolean {
  return row.problem === null && !row.needsTrackingNumber
}

/** What insurance adds to a row: 0 when the courier's own price already holds it, null unknown. */
export function insuranceAdds(row: CourierRow): number | null {
  if (!row.insurance) return null
  return row.insurance.source === 'courier' ? 0 : row.insurance.pricePaise
}

/** What the merchant pays for a row, or null when the courier gives its price only on booking. */
export function rowPrice(row: CourierRow, insured: boolean): number | null {
  if (row.pricePaise === null) return null
  return row.pricePaise + (insured ? (insuranceAdds(row) ?? 0) : 0)
}

/** Whether insurance starts on: what the shopper paid for, else the store's setting. */
export function startsInsured(quote: ParcelQuote | undefined, draft: ShipmentDraft): boolean {
  return quote?.checkout?.insured === true || draft.insureByDefault
}

/**
 * The courier list: the shopper's route first, then the recommended one, then by price, with the
 * ones that cannot take the parcel last. Badges are worked out again on the insured prices.
 */
export function courierList(rows: readonly CourierRow[], insured: boolean): CourierRow[] {
  const badged = assignBadges(
    rows
      .filter((r) => !r.needsTrackingNumber)
      .map((r) => (r.problem === null ? { ...r, pricePaise: rowPrice(r, insured) } : r)),
  )
  const asked = new Map(rows.map((r) => [r.optionKey, r]))
  const rank = (r: CourierRow) =>
    !isBookable(r) ? 3 : r.chosenAtCheckout ? 0 : r.badges.includes('recommended') ? 1 : 2
  return (
    badged
      // `sort`, not `toSorted`: the phone's engine (Hermes) has no `toSorted`. `badged` is our own copy.
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          (a.pricePaise ?? Number.POSITIVE_INFINITY) - (b.pricePaise ?? Number.POSITIVE_INFINITY) ||
          0,
      )
      // The rows keep the courier's own price (`rowPrice` adds the insurance); only badges change.
      .map((r) => ({ ...(asked.get(r.optionKey) ?? r), badges: r.badges }))
  )
}

/** The row to book: the one tapped while it can still be booked, else the first of the list. */
export function pickedRow(list: readonly CourierRow[], tapped: string | null): CourierRow | null {
  return list.find((r) => r.optionKey === tapped && isBookable(r)) ?? list.find(isBookable) ?? null
}

/** The booking, as the admin sends it: the charge saved is the price before insurance. */
export function bookingInput(
  order: DraftOrder,
  parcel: DraftParcel,
  parsed: ParsedPackage,
  row: CourierRow,
  insured: boolean,
): BookInput {
  return {
    orderId: order.orderId,
    providerId: row.providerId,
    serviceId: row.serviceId ?? undefined,
    serviceLabel: row.providerLabel.slice(0, 80) || undefined,
    fulfillmentOrderId: parcel.id ?? undefined,
    pickupLocationId: parcel.pickupLocationId,
    weightGrams: parsed.weightGrams,
    dimensionsCm: parsed.dimensionsCm,
    paymentMode: order.paymentMode,
    codAmountPaise: parsed.codAmountPaise,
    insured,
    quotedChargePaise: row.pricePaise ?? undefined,
  }
}

/** Statuses that mean the parcel is booked and not called off. */
const CALLED_OFF: ReadonlySet<string> = new Set(['cancelled', 'rto'])

/**
 * After a lost answer: the shipment now on the order when it is a new one, so the app can say it
 * was booked instead of asking to book again.
 */
export function newShipment<S extends { id: string; status: string }>(
  now: S | null | undefined,
  beforeId: string | null,
): S | null {
  return now && now.id !== beforeId && !CALLED_OFF.has(now.status) ? now : null
}
