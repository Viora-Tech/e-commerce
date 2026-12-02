/** A courier's bill read back after booking: the shape `ShippingProvider.billedCharges` returns and core's courier bill import builds. */

/**
 * A courier's bill for one booked parcel, from its API or its wallet export (`billedCharges`,
 * core's courier bill import). Amounts are paise, GST included, refunds already netted off.
 */
export type BilledCharge = {
  /** Freight (and COD, RTO) the courier billed in all; null when the bill names no freight. */
  freightPaise: number | null
  /** Insurance the courier billed for it (Delhivery Protect), when the bill names it. */
  insurancePaise?: number | null | undefined
  /** What the courier first charged at booking, when the bill shows it. */
  initialPaise?: number | null | undefined
  /** The weight it charged, in grams (its re-weigh). */
  chargedWeightGrams?: number | null | undefined
  zone?: string | null | undefined
  mode?: string | null | undefined
  /** When it made its latest charge; null when it does not say. */
  at?: Date | null | undefined
  /** Each charge and refund, oldest first, for the parcel's history. */
  entries?: readonly BilledChargeEntry[] | undefined
}

/** One courier charge (positive) or refund (negative) for a parcel. */
export type BilledChargeEntry = {
  at: string
  paise: number
  kind: 'freight' | 'insurance'
  /** The courier's status when it charged ("Manifested", "In Transit", "Not Picked"). */
  status?: string | undefined
  weightGrams?: number | undefined
  /** Its transaction id, so a re-import does not add it twice. */
  ref?: string | undefined
}
