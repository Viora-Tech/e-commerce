/** SOURCE OF TRUTH: SavedCourierOrder — WHAT: an order a courier has saved for a parcel but not (surely) been paid for yet, and how an adapter asks the platform to remember it / WHY: ShipGlobal books in two calls (save, then pay for the label); when the second fails the next try must continue the same order, not add another / WHERE: @commerce/core shipping/saved-order.ts keeps them, packages/shipping-shipglobal/src/booking.ts uses them */

export type SavedCourierOrder = {
  /** The courier's number for it. */
  number: string
  /** A hash of what was sent with it: another service, weight, box, address, item or value changes it. */
  details: string
  /**
   * `unpaid`: the courier refused the label, no money was taken. `unclear`: the label call never
   * answered. `asked`: still unclear (or paid with old details), and staff were told that the
   * next try cancels it and starts again.
   */
  payment: 'unpaid' | 'unclear' | 'asked'
}

/** What a booking gets from the platform when its courier has `cancelSavedOrder`. */
export type SavedOrderMemory = {
  /** Orders this courier already saved for this very parcel, never another parcel's. */
  savedOrders?: SavedCourierOrder[] | undefined
  /** Remember (or update) one now; it stays even when the booking fails. */
  saveOrder?: ((saved: SavedCourierOrder) => Promise<void>) | undefined
  /** It is gone at the courier: forget its number. */
  forgetOrder?: ((number: string) => Promise<void>) | undefined
}

/** Why a saved order could not be continued; the admin words each step in the staff's language. */
export type SavedOrderStep =
  /** The courier's wallet is short: add money, then book again. */
  | 'add_money'
  /** Refused for another reason (`said`). */
  | 'label_refused'
  /** The label call never answered: paid or not, nobody knows. */
  | 'unclear'
  /** Still unknown: the next try cancels it and starts again. */
  | 'will_replace'
  /** Paid at the courier with the details from before a change; the next try cancels it. */
  | 'paid_before'
  /** The courier already has the parcel, with the details from before a change. */
  | 'on_its_way'
  /** The details changed and the courier would not cancel the old order. */
  | 'not_cancelled'
