/** SOURCE OF TRUTH: rechargeOf, RECHARGE_MIN_PAISE, RECHARGE_MIN_GRAMS
 * WHAT:  pure: whether a courier charged a parcel more than it was booked at (a re-weigh, a zone
 *        or mode change, extra services) and by how much, from the shipment's booked and billed
 *        columns (0287).
 * WHY:   one rule for the order's parcel note, the Weight disputes list (its SQL mirrors it in
 *        weight-disputes.ts) and the product page warning.
 * WHERE: api describeShipment; shipping/weight-disputes.ts.
 */

/** A charge this much over the booking counts (₹1: rounding is not a dispute). */
export const RECHARGE_MIN_PAISE = 100
/** A charged weight this much over what was sent counts (couriers round grams). */
export const RECHARGE_MIN_GRAMS = 50

export type RechargeFacts = {
  /** What the merchant sent (the booking's weight). */
  weightGrams: number | null
  chargedWeightGrams: number | null
  bookedChargePaise: number | null
  billedChargePaise: number | null
}

export type Recharge = {
  /** Billed minus booked; 0 when either is unknown or it was billed less. */
  extraPaise: number
  /** Charged weight minus what was sent; 0 when either is unknown or it is lower. */
  weightUpGrams: number
  /** The courier charged more than booked, or charged a higher weight than sent. */
  recharged: boolean
}

export function rechargeOf(f: RechargeFacts): Recharge {
  const extra =
    f.billedChargePaise != null && f.bookedChargePaise != null
      ? f.billedChargePaise - f.bookedChargePaise
      : 0
  const up =
    f.chargedWeightGrams != null && f.weightGrams != null && f.weightGrams > 0
      ? f.chargedWeightGrams - f.weightGrams
      : 0
  return {
    extraPaise: Math.max(0, extra),
    weightUpGrams: Math.max(0, up),
    recharged: extra >= RECHARGE_MIN_PAISE || up > RECHARGE_MIN_GRAMS,
  }
}
