/**
 * The weight RapidShyp books and bills, kept to the parcel's real weight.
 *
 * WHAT WENT WRONG (19 Dec 2026, order 2614): we sent 1.08 kg for two products, RapidShyp booked
 * 3 kg and charged ₹685.72 for a ₹399 parcel. RapidShyp keeps its own product list
 * (Settings > Product) and adds a product the first time it is booked. With no weight on the item,
 * the new entry got the whole parcel's weight (1500 g each), and the order then weighed the sum
 * of its products (1500 + 1500), not our `packageDetails`. Order 2604 was booked with exactly
 * what its product entry held too. This is read from the panel: RapidShyp's docs do not say which
 * weight wins.
 *
 * SO, IN THREE STEPS:
 *  1. `itemWeights` + `skuOf`: every item goes with its own weight and the shop's SKU. The weights
 *     times the units add up to the parcel's weight, packing included, so the parcel weighs the
 *     same whichever figure RapidShyp uses. The SKU also leaves the old product entries behind:
 *     those are filed under the title in capitals, some with a whole parcel's weight on them.
 *     An item with no usable SKU still meets its old entry, and an entry can go out of date when
 *     a product's weight changes here. That is what step 2 is for.
 *  2. `checkWeight`: before a courier is put on (that is when the wallet is charged) the weight
 *     RapidShyp applied is read back. Clearly heavier: the package is set once more and read
 *     again; still heavier: nothing is booked and staff are told which products to correct.
 *  3. `bookedWeightNote`: a weight seen only once the AWB exists (`assign_awb`, the wrapper) is
 *     put on the order's timeline. Nothing is cancelled for it: the parcel is booked by then.
 *
 * A weight that cannot be read never stops a booking.
 */

import { CourierError, type CreateShipmentInput, type ShipmentLine } from '@commerce/shipping'
import type { BookingCalls } from './booking'
import { lookUpOrderInfo } from './order-info'
import { packageDetails, packageRefusal } from './package'

type Parcel = Pick<CreateShipmentInput, 'weightGrams' | 'dimensionsCm'>

/** The shop's SKU when RapidShyp takes it (docs: 3 to 200 characters), else none is sent. */
export function skuOf(line: Pick<ShipmentLine, 'sku'>): string | undefined {
  const sku = line.sku?.trim() ?? ''
  return sku.length >= 3 && sku.length <= 200 ? sku : undefined
}

/**
 * One unit's weight in whole grams for each line, so that weight x units adds up to the parcel
 * weight we send. The parcel's weight (packing, box volume or the merchant's own figure included)
 * is shared out by the products' own weights. A product with none counts as the average of the
 * others; with no weight known at all, every unit counts the same. Never 0.
 *
 * Units that do not divide evenly leave the sum a few grams under, never over: one gram over a
 * 500 g step would cost the next step. (Only items so light they are raised to 1 g can go over.)
 */
export function itemWeights(
  lines: ReadonlyArray<Pick<ShipmentLine, 'quantity' | 'unitWeightGrams'>>,
  parcelGrams: number,
): number[] {
  const units = (l: { quantity: number }) => Math.max(l.quantity, 1)
  const known = lines.filter((l) => (l.unitWeightGrams ?? 0) > 0)
  const knownUnits = known.reduce((n, l) => n + units(l), 0)
  const knownGrams = known.reduce((n, l) => n + units(l) * (l.unitWeightGrams ?? 0), 0)
  const standIn = knownUnits ? knownGrams / knownUnits : 1
  const own = lines.map((l) => ((l.unitWeightGrams ?? 0) > 0 ? (l.unitWeightGrams ?? 0) : standIn))
  const total = lines.reduce((n, l, i) => n + units(l) * (own[i] ?? 0), 0)

  const exact = own.map((w) => (parcelGrams * w) / total)
  const grams = exact.map((w) => Math.max(Math.floor(w), 1))
  let left = parcelGrams - lines.reduce((n, l, i) => n + units(l) * (grams[i] ?? 0), 0)
  // Grams lost to rounding go back to the lines that lost most, when all their units can have one.
  const byLoss = lines
    .map((l, i) => ({ i, units: units(l), lost: (exact[i] ?? 0) - (grams[i] ?? 0) }))
    .sort((a, b) => b.lost - a.lost)
  for (const line of byLoss) {
    if (line.units > left) continue
    grams[line.i] = (grams[line.i] ?? 0) + 1
    left -= line.units
  }
  return grams
}

/**
 * The whole parcel as ONE item, filed under an SKU of its own (`ORDER-<ref>`).
 *
 * WHY (24 Dec 2026, order 2635): RapidShyp ignores `productWeight`. A product it has not seen is
 * saved in its list (Settings > Product) with the whole parcel's weight, and the order weighs the
 * sum of its products: 7 skates in a 0.5 kg box were booked at 2.6 kg (₹218.09 instead of about
 * ₹108). One item with a fresh SKU is always a new entry, saved at the parcel's weight, so the order
 * weighs exactly the parcel. The name still lists what is inside; the price is the items' total.
 */
export function parcelItem(
  lines: ReadonlyArray<Pick<ShipmentLine, 'title' | 'quantity' | 'unitPricePaise'>>,
  ref: string,
  parcelGrams: number,
) {
  const inside = lines.map((l) => (l.quantity > 1 ? `${l.quantity} x ${l.title}` : l.title))
  const paise = lines.reduce((sum, l) => sum + Math.round(l.unitPricePaise) * l.quantity, 0)
  return {
    itemName: `Order ${ref}: ${inside.join(', ')}`.slice(0, 250),
    sku: `ORDER-${ref}`.slice(0, 200),
    units: 1,
    unitPrice: paise / 100,
    tax: 0,
    productWeight: parcelGrams,
  }
}

/** Couriers price in steps of 500 g, so a weight inside the parcel's own step costs no more. */
const STEP_GRAMS = 500
/** Past the step, up to 10% over still passes: rounding, not another parcel's weight. */
const OVER = 1.1

/**
 * What a courier rightly bills for this parcel: its weight, or its box's volume (cm³ ÷ 5 = g)
 * when that is more. A light parcel in a big box is meant to come back heavier than its weight.
 */
export function expectedGrams(input: Parcel): number {
  const p = packageDetails(input)
  const volume = Math.ceil((p.packageLength * p.packageBreadth * p.packageHeight) / 5)
  return Math.max(p.packageWeight, volume)
}

const isHeavy = (grams: number, expected: number) =>
  grams > Math.max(Math.ceil(expected / STEP_GRAMS) * STEP_GRAMS, expected * OVER)

export type WeightReading =
  /** Not given, 0, or not a number. */
  | { state: 'unknown' }
  | { state: 'ok' }
  /** Clearly heavier than the parcel, whatever the unit. */
  | { state: 'heavy'; grams: number }
  /** Right or light in grams, heavy in kilograms, and nothing says which. */
  | { state: 'unclear'; said: string }

/**
 * Read an applied weight from RapidShyp. Its docs name no unit; their samples (1600.0, 2433.399)
 * can only be grams, so a bare number is grams. Heavier than the parcel in grams is heavier still
 * in kilograms, so "heavy" holds either way. A small bare number (3 for a 1080 g parcel) is too
 * light to be grams and may be kilograms: that is "unclear" and never refuses a booking.
 */
export function readWeight(raw: unknown, input: Parcel): WeightReading {
  const said = typeof raw === 'number' || typeof raw === 'string' ? String(raw).trim() : ''
  const m = /^(\d[\d,]*(?:\.\d+)?)\s*(kgs?|gms?|grams?|g)?\.?$/i.exec(said)
  const value = Number(m?.[1]?.replace(/,/g, ''))
  if (!Number.isFinite(value) || value <= 0) return { state: 'unknown' }
  const unit = m?.[2]?.toLowerCase()
  const expected = expectedGrams(input)
  const grams = unit?.startsWith('k') ? value * 1000 : value
  if (isHeavy(grams, expected)) return { state: 'heavy', grams }
  const maybeKilograms = !unit && value < 100 && value < expected / 5
  if (maybeKilograms && isHeavy(value * 1000, expected)) return { state: 'unclear', said }
  return { state: 'ok' }
}

const kg = (grams: number) => `${Math.round(grams / 10) / 100} kg`

const unclearNote = (said: string, input: Parcel, ref: string) =>
  `RapidShyp shows the weight of order ${ref} as "${said}" and does not say if that is grams or kilograms. We sent ${kg(input.weightGrams)}. Check the weight in RapidShyp.`

/** The timeline line for the weight RapidShyp gave once the AWB existed, or none when it is right. */
export function bookedWeightNote(
  raw: unknown,
  input: Parcel,
  ref: string,
  /** What `checkWeight` had to say before the AWB; a readable weight here replaces it. */
  earlier?: string,
): string | undefined {
  const read = readWeight(raw, input)
  if (read.state === 'unknown') return earlier
  if (read.state === 'unclear') return unclearNote(read.said, input, ref)
  if (read.state === 'ok') return undefined
  return `RapidShyp booked ${kg(read.grams)} instead of ${kg(input.weightGrams)} for order ${ref}, so it may charge more. Correct the product weights in RapidShyp > Settings > Product, and ask RapidShyp to correct this shipment.`
}

/** The order's shipment weight on RapidShyp now, from Get Order Info. Never throws. */
async function appliedWeight(
  calls: BookingCalls,
  input: Parcel,
  ref: string,
  shipmentId: string,
): Promise<WeightReading> {
  const info = await lookUpOrderInfo(calls, ref, shipmentId)
  // Another shipment's weight says nothing about this one.
  return info.id === shipmentId ? readWeight(info.appliedWeight, input) : { state: 'unknown' }
}

/** "Pad One (SKU PAD-1): 540 g": what each product should weigh in RapidShyp's list. */
function productWeights(input: CreateShipmentInput): string {
  const grams = itemWeights(input.lines, packageDetails(input).packageWeight)
  const each = input.lines.map((l, i) => {
    const sku = skuOf(l)
    return `${l.title}${sku ? ` (SKU ${sku})` : ''}: ${grams[i]} g`
  })
  const more = each.length - 5
  return each.slice(0, 5).join(', ') + (more > 0 ? ` and ${more} more` : '')
}

/**
 * Before a courier is put on `shipmentId`: is the weight RapidShyp applied the parcel's own?
 * Clearly heavier, Update Order sets the package once (`packageSet`: it was just set, so it is
 * not asked again) and the weight is read again. Still heavier: `leave` says what becomes of the
 * order, and the booking stops. Comes back with the shipment id to use (Update Order can answer
 * a new one) and a note for the timeline when the weight was not clear.
 */
export async function checkWeight(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  shipmentId: string,
  opts: { packageSet: boolean; leave: () => Promise<string> },
): Promise<{ shipmentId: string; note?: string | undefined }> {
  let id = shipmentId
  let read = await appliedWeight(calls, input, ref, id)
  if (read.state === 'heavy' && !opts.packageSet) {
    const first = read
    const update = await packageRefusal(calls.post, calls.config.storeName, ref, input)
    id = update.shipmentId ?? id
    read = await appliedWeight(calls, input, ref, id)
    // Not readable now and the update was refused: what was read before still stands.
    if (read.state === 'unknown' && update.refused) read = first
  }
  if (read.state === 'unclear') return { shipmentId: id, note: unclearNote(read.said, input, ref) }
  if (read.state !== 'heavy') return { shipmentId: id }
  throw new CourierError(
    'rejected',
    calls.provider,
    `RapidShyp would bill order ${ref} as ${kg(read.grams)}, but this parcel is ${kg(input.weightGrams)}, so it was not booked. ${await opts.leave()} RapidShyp uses the weights saved in its own product list. In RapidShyp > Settings > Product, correct the weight (and size) of ${productWeights(input)}. Then book again.`,
    { reason: `applied weight ${read.grams} g, sent ${input.weightGrams} g` },
  )
}
