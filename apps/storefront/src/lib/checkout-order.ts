/** SOURCE OF TRUTH: what checkout sends with Pay — WHAT: the form `checkoutAction` places an order from / WHY: split from `cart-actions.ts`; every amount is worked out again on the server */
import type { ShownTotal } from '@commerce/core'
import type { ParcelKeysForm } from './delivery-options'

export type CheckoutForm = {
  /** The full name; with Settings → Checkout splitting it (#154), its parts come too. */
  name: string
  firstName?: string
  lastName?: string
  email: string
  phone: string
  line1: string
  line2: string
  city: string
  /** An Indian state code; abroad, the state, province or region as typed (may be blank). */
  stateCode: string
  /** A PIN code in India; the postcode abroad. */
  pincode: string
  /** ISO 3166-1 country of the address; left out means India. */
  countryCode?: string
  payment: string
  /** Gift card codes applied in the summary; each is re-checked here before it is spent. */
  giftCards?: string[]
  /** Spend the signed-in shopper's store credit (whose: the session, never the form; guest: none). */
  useStoreCredit?: boolean
  /** The shipping rate picked in the summary; re-priced on the server. */
  shippingRate?: string
  /**
   * Delivery options app: the quote the cards came from, the sub-choice ("Blue Dart Air") and
   * the insurance tick. Priced on the server from the quote snapshot, never from the client.
   */
  deliveryQuote?: { quoteId: string; routeKey: string | null; insured: boolean } & ParcelKeysForm
  /** Business buyer's GSTIN and name, when the store shows the field (Settings → Checkout). */
  gstin?: string
  businessName?: string
  /** Order note (store turned notes on); "Want a different courier?" from the Delivery step. */
  note?: string
  courierRequest?: string
  /** Home, Office or Other: the tag a signed-in shopper's new address is saved with. */
  label?: string
  /** The marketing ticks under Contact; unticked sends nothing. */
  marketing?: { email: boolean; whatsapp: boolean }
  /** "Share this order with our advertising partners" (never pre-ticked): server Purchase to ad pixels. */
  shareOrder?: boolean
  /** "Yes, order again" after being asked about the same items ordered a little while ago. */
  orderAgain?: boolean
  /**
   * The total this page showed when Pay was pressed. Only compared with what is about to be
   * charged (core `order/shown-total.ts`); an older open page sends none and is not stopped.
   */
  shownTotal?: ShownTotal
}
