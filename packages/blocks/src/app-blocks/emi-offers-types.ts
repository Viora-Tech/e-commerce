/**
 * The EMI & pay later app's offer for one product price, as the product page hands it to
 * `EmiOffersBlock`: worked out by `emiOfferFor` in `@commerce/plugin-emi/offer-for` (the app
 * depends on this package, not the other way round). Plain data, so it crosses from the server
 * into the client block and into an app block's `appBlockContext`.
 */

/** Who gives the EMI. */
export type EmiProviderId = 'razorpay' | 'cashfree' | 'snapmint' | 'velocity'

/**
 * One plan: so much a month for so many months. Velocity's (pay later): `months` is how many
 * equal parts and `monthlyPaise` each part.
 */
export type EmiPlan = {
  months: number
  monthlyPaise: number
  /** Paid at checkout before the monthly instalments (Snapmint); null when there is none. */
  downPaymentPaise: number | null
  /** True when the plan adds nothing to the price, false when it does, null when unknown. */
  noCost: boolean | null
  /** What the plan adds to the price in total, when known and above zero. */
  extraPaise: number | null
  /** Card EMI: the bank's yearly interest rate in percent (14 = 14% p.a.); absent otherwise. */
  ratePct?: number | null | undefined
}

/** One bank's card EMI plans for the price (Razorpay), as Razorpay's own widget lists them. */
export type EmiBankOffer = {
  /** Razorpay's bank code (`HDFC`, `ICIC`, `HDFC_DC` for its debit card EMI). */
  code: string
  /** Debit card EMI (`_DC` codes); credit card EMI otherwise. */
  debit: boolean
  /** The lowest monthly amount among `plans`. */
  monthlyPaise: number
  plans: EmiPlan[]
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
  /**
   * Razorpay: every bank with card EMI for the price, from Razorpay's own plans; null or absent
   * when they could not be read (the sheet then shows Razorpay's widget or the estimate).
   */
  banks?: EmiBankOffer[] | null | undefined
}

/**
 * What a plan's "Choose" button preselects at checkout (`/checkout/start?pay=…`): a lender
 * (Snapmint, Velocity), or the gateway with card EMI (Razorpay, Cashfree).
 */
export type EmiPayChoice = 'snapmint' | 'velocity' | 'razorpay_emi' | 'cashfree_emi'

/**
 * Buys the selected variant with this way to pay: where checkout opens (`{ href }`, Buy it now's
 * own cart), or a refusal (`{ error }`). `undefined` means it went into the cart, and the
 * sheet opens the usual checkout entry (`emiCheckoutHref`).
 */
export type EmiBuy = (
  choice: EmiPayChoice,
) => Promise<{ href: string } | { error: string } | undefined>

/** What the widget shows besides the plans, as the merchant set it in the app. */
export type EmiOfferDisplay = {
  /** The merchant's offers line under the cards; null hides it. */
  offersText: string | null
  /** "Secured by Razorpay · Your bank sets the final plan at payment" under the widget. */
  securedBy: boolean
  /** Snapmint's plans show the part paid now. */
  showDownPayment: boolean
  /** Razorpay's cardless EMI or pay later is on: the Cardless tab says more ways are at payment. */
  laterAtPayment: boolean
}

export type EmiOffersContext = {
  amountPaise: number
  /** The cheapest monthly amount across providers: the number on the line under the price. */
  monthlyPaise: number
  /** The provider the line names. */
  cheapest: EmiProviderId
  /** Every provider with a plan for this price, in the store's order. */
  providers: EmiProviderOffer[]
  /** Absent: the defaults (footer shown, no offers line, part paid now shown). */
  display?: EmiOfferDisplay | undefined
}

/**
 * A discount the Offers tab may show for the product (`dealDiscountsFor` in
 * `@commerce/plugin-emi/deals` picked it: active, in date, for this product, and for a code,
 * chosen by the merchant). `code` is null for an automatic discount. `value`: basis points for
 * `percent`, paise for `fixed` (the product's own value for a per-product discount).
 */
export type EmiDealDiscount = {
  code: string | null
  method: 'percent' | 'fixed' | 'free_shipping'
  value: number
  minSubtotalPaise: number | null
  minQuantity: number | null
}

/** A bank or card offer the merchant typed in the app. */
export type EmiDealBankOffer = { title: string; detail: string }

/**
 * Everything the product page's Offers card and tab can list, as the server resolved it for the
 * product (each kind only when the merchant turned it on). Serialisable; amounts are worked out
 * in the browser for the selected variant (`emi-deals-view.ts`).
 */
export type EmiDeals = {
  /** The store's UPI discount (`store.payments.adjustments.manual`, negative); null for none. */
  upi: { type: 'fixed' | 'percent'; value: number } | null
  bankOffers: EmiDealBankOffer[]
  discounts: EmiDealDiscount[]
  /**
   * The free-shipping line: `charged` false when the store charges no shipping at all, else
   * the order value from which this product ships free in India. Null hides the line (the kind
   * is off, or the Delivery options app prices shipping per courier, so no promise is made).
   */
  shipping: { charged: boolean; freeAbovePaise: number | null } | null
}

/** One row in the Offers tab, ready to draw. */
export type EmiDealItem = {
  key: string
  kind: 'upi' | 'bank' | 'code' | 'automatic' | 'shipping'
  title: string
  detail: string | null
  /** What it saves on this price, in paise; null when not a rupee amount (or not reached). */
  savingPaise: number | null
  /** The code to copy; null for anything else. */
  code: string | null
}
