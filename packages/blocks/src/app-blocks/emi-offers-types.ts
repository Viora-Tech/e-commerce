/**
 * The EMI & pay later app's offer for one product price, as the product page hands it to
 * `EmiOffersBlock`: worked out by `emiOfferFor` in `@commerce/plugin-emi/offer-for` (the app
 * depends on this package, not the other way round). Plain data, so it crosses from the server
 * into the client block and into an app block's `appBlockContext`.
 */

/** Who gives the EMI. */
export type EmiProviderId = 'razorpay' | 'cashfree' | 'snapmint'

/** One plan: so much a month for so many months. */
export type EmiPlan = {
  months: number
  monthlyPaise: number
  /** Paid at checkout before the monthly instalments (Snapmint); null when there is none. */
  downPaymentPaise: number | null
  /** True when the plan adds nothing to the price, false when it does, null when unknown. */
  noCost: boolean | null
  /** What the plan adds to the price in total, when known and above zero. */
  extraPaise: number | null
}

/** One provider's plans for the price. */
export type EmiProviderOffer = {
  id: EmiProviderId
  /** The lowest monthly amount among `plans`. */
  monthlyPaise: number
  /** Worked out from common tenures, not the provider's own terms: shown as "from ₹X". */
  estimate: boolean
  plans: EmiPlan[]
  /** Razorpay's public key id, for its official widget in the plans list; null otherwise. */
  razorpayKeyId: string | null
}

export type EmiOffersContext = {
  amountPaise: number
  /** The cheapest monthly amount across providers: the number on the line under the price. */
  monthlyPaise: number
  /** The provider the line names. */
  cheapest: EmiProviderId
  /** Every provider with a plan for this price, in the store's order. */
  providers: EmiProviderOffer[]
}
