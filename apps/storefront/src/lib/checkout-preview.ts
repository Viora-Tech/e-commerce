import { formatPaise } from '@commerce/blocks'
import type { CartView } from '@commerce/core'
import { applyPaymentAdjustment, type PaymentAdjustmentValue } from '@commerce/core/adjustment-math'
import {
  type CheckoutSettings,
  checkoutRuleSubtotalPaise,
  codDecision,
  minimumOrderShortfall,
  RECOMMENDED_METHOD,
} from '@commerce/core/checkout-rules'
import { lowestEmiPaise } from '@commerce/core/emi'
import { hiddenPaymentMethods } from '@commerce/core/payment-method-checks'
import type { PaymentMethodRule } from '@commerce/core/payment-method-rules'
import { formatMoney } from '@commerce/money'
import { type EmiOffersConfig, emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { checkoutContent as content } from '@/data/checkout'
import { deliveryOptionsContent as appCopy } from '@/data/delivery-options'
import { storeCreditCheckoutContent } from '@/data/store-credit'
import type { CheckoutResult } from '@/lib/checkout-result'
import type { AppliedGiftCard } from '@/lib/gift-card-actions'
import type { CheckoutMethod } from '@/lib/payments'
import type { CheckoutRate, CheckoutShipping } from '@/lib/shipping'

/*
 * The checkout form's previews, pure so they are tested on their own: what the summary
 * shows, which ways to pay are on offer and in what order. `placeOrder` recomputes every
 * amount on the server; nothing here is trusted.
 */

/** What the shipping row says: a price, "Free", or a prompt before the address is checked. */
export type ShippingRow =
  | { kind: 'price'; paise: number; name: string | null }
  | { kind: 'pending' }

/** How much each applied card covers, in order, and what is left to pay. Preview only. */
function spendCards(cards: AppliedGiftCard[], totalPaise: number) {
  let left = totalPaise
  const rows = cards.map((c) => {
    const amountPaise = Math.min(c.balancePaise, left)
    left -= amountPaise
    return { ...c, amountPaise }
  })
  return { rows, duePaise: left }
}

/** Whether the applied cards cover the order before any payment fee; enough to decide COD, preview only. */
const coveredByCardsBefore = (cards: AppliedGiftCard[], goodsPaise: number): boolean =>
  cards.reduce((sum, c) => sum + c.balancePaise, 0) >= goodsPaise

/**
 * The store credit checkout offers: the balance of a signed-in shopper, never a guest's
 * (`checkoutAction` passes only the session's customer to `placeOrder` as well).
 */
export const storeCreditOffered = (signedIn: boolean, balancePaise: number): number =>
  signedIn ? Math.max(0, balancePaise) : 0

/** A basket of only gift cards: emailed, so no delivery check, and paid online. */
export const isDigitalOnly = (cart: CartView): boolean =>
  cart.lines.length > 0 && cart.lines.every((l) => l.giftCard)

/** Whether a way to pay takes UPI: Decentro's QR, or a gateway with UPI on. */
export function takesUpi(m: CheckoutMethod): boolean {
  if (m.id === 'decentro') return true
  if (m.id === 'razorpay' || m.id === 'cashfree') return !m.methods || m.methods.includes('upi')
  return false
}

/** UPI first, then the gateways' other methods, then transfers, cash on delivery last. */
function methodRank(m: CheckoutMethod): number {
  if (m.id === 'cod') return 4
  if (m.id === 'decentro') return 0
  if (takesUpi(m)) return 1
  if (m.id === 'razorpay' || m.id === 'cashfree' || m.id === 'snapmint' || m.id === 'velocity')
    return 2
  return 3
}

/**
 * The ways to pay on offer for this basket, UPI first and cash on delivery last (the
 * merchant's order breaks ties). COD never pays for gift cards.
 */
export function offeredMethods(cart: CartView, methods: CheckoutMethod[]): CheckoutMethod[] {
  const offered = isDigitalOnly(cart) ? methods.filter((m) => m.id !== 'cod') : methods
  return offered
    .map((m, i) => ({ m, i }))
    .sort((a, b) => methodRank(a.m) - methodRank(b.m) || a.i - b.i)
    .map(({ m }) => m)
}

/**
 * Which way to pay wears Recommended (Settings → Checkout): the store's choice when a shopper
 * can pick it for this order, else none; "none" is none; automatic is the first one, never cash
 * on delivery. No badge when there is nothing to choose between.
 */
export function recommendedMethodId(
  methods: CheckoutMethod[],
  chosen: string,
  codBlocked = false,
): string | null {
  if (methods.length < 2 || chosen === RECOMMENDED_METHOD.none) return null
  if (chosen === RECOMMENDED_METHOD.automatic) {
    const first = methods.find((m) => !m.blocked)
    return first && first.id !== 'cod' ? first.id : null
  }
  if (chosen === 'cod' && codBlocked) return null
  return methods.some((m) => m.id === chosen && !m.blocked) ? chosen : null
}

type MethodView = {
  title: string
  hint: string | null
  icon: 'phone' | 'card' | 'cash' | 'bank'
  /** The gateway's brand when the option is a gateway ("Razorpay"), else null. */
  brand: string | null
}

/** The payment gateways' brand names, by provider id. */
const gatewayBrand = (m: CheckoutMethod): string | null => content.gatewayBrands[m.id] ?? null

/**
 * What a shopper reads for each way to pay. A gateway is titled by its brand ("Razorpay",
 * "Cashfree"), since a store may offer several, with what it takes as the hint
 * ("UPI · Cards · Netbanking"); UPI, cash on delivery and transfers say what they are.
 */
export function methodView(m: CheckoutMethod): MethodView {
  const names = m.methods?.map((id) => content.onlineMethodNames[id]).filter(Boolean) ?? []
  if (m.id === 'cod')
    return { title: content.methods.cod, hint: content.methods.codHint, icon: 'cash', brand: null }
  if (m.id === 'decentro')
    return {
      title: content.methods.upi,
      hint: content.methods.upiHint,
      icon: 'phone',
      brand: content.upiBrand,
    }
  if (m.id === 'snapmint')
    return {
      title: content.methods.snapmint,
      hint: content.methods.snapmintHint,
      icon: 'card',
      brand: null,
    }
  if (m.id === 'velocity')
    return {
      title: content.methods.velocity,
      hint: content.methods.velocityHint,
      icon: 'card',
      brand: null,
    }
  // Markets: a transfer abroad, to the shop's account in the shopper's currency.
  if (m.id === 'manual' && m.abroad) {
    return {
      title: content.methods.bankAbroad,
      hint: content.methods.bankAbroadHint(m.abroad.currency),
      icon: 'bank',
      brand: null,
    }
  }
  if (m.id === 'manual') {
    const kinds = m.manualKinds
    const title =
      kinds?.length === 1
        ? kinds[0] === 'upi'
          ? content.methods.manualUpi
          : content.methods.manualBank
        : content.methods.manual
    return {
      title,
      hint: content.methods.manualHint,
      icon: 'bank',
      brand: null,
    }
  }
  const brand = gatewayBrand(m)
  // Abroad a gateway takes cards (and PayPal), never UPI or netbanking.
  if (brand && m.abroad) {
    return {
      title: brand,
      hint: m.abroad.paypal ? content.methods.gatewayAbroadPaypal : content.methods.gatewayAbroad,
      icon: 'card',
      brand,
    }
  }
  if (brand) {
    const takes = takesUpi(m) ? content.methods.gatewayWithUpi : content.methods.gatewayNoUpi
    return {
      title: brand,
      hint: names.length ? names.join(' · ') : takes,
      icon: takesUpi(m) ? 'phone' : 'card',
      brand,
    }
  }
  return { title: m.label, hint: null, icon: 'card', brand: null }
}

/**
 * The gateways that process the money on this checkout, once each: ["Razorpay", "Cashfree"].
 * Only the `picked` one when it is a gateway: the line beside Pay names who takes this payment.
 */
export function processorNames(methods: CheckoutMethod[], picked?: string): string[] {
  const brand = methods.filter((m) => m.id === picked).map(gatewayBrand)[0]
  if (brand) return [brand]
  return [...new Set(methods.flatMap((m) => gatewayBrand(m) ?? []))]
}

type CheckoutTotalsInput = {
  cart: CartView
  methods: CheckoutMethod[]
  settings: CheckoutSettings
  discountPaise: number
  shipping: CheckoutShipping | null
  rate: CheckoutRate | undefined
  giftCards: AppliedGiftCard[]
  /** The shopper's pick; a blocked cash on delivery falls back to the first online method. */
  picked: string
  pincode: string
  /** A deposit pre-order's balance, charged later. */
  laterPaise: number
  /** Settings → Payments → Payment rules (#150): ways to pay hidden for some orders. */
  methodRules?: readonly PaymentMethodRule[] | undefined
  /** The address is outside India: cash on delivery is not offered at all. */
  abroad?: boolean | undefined
  /**
   * The signed-in shopper's store credit balance when they use it, else 0. Spent after gift
   * cards on what is due now (`placeOrder` does the same); never on a gift card basket.
   */
  storeCreditPaise?: number | undefined
}

/**
 * Every amount the form shows, and whether cash on delivery is allowed, in one pass. The
 * same order as `placeOrder` (discount, payment fee, shipping, gift cards, store credit), preview
 * only.
 */
export function checkoutTotals(input: CheckoutTotalsInput) {
  const { cart, methods, settings, discountPaise, shipping, rate, giftCards } = input
  const digitalOnly = isDigitalOnly(cart)
  const credit = digitalOnly ? 0 : Math.max(0, input.storeCreditPaise ?? 0)
  const discounted = Math.max(0, cart.subtotalPaise - discountPaise)
  const shippingPaise = digitalOnly ? 0 : (rate?.pricePaise ?? 0)
  const delivery = shipping?.delivery
  // Settings → Checkout's COD limit and minimum judge only the lines that are not gift cards.
  const ruleSubtotal = checkoutRuleSubtotalPaise(cart.lines, discountPaise)
  const codRule = codDecision(settings.cod, {
    pincode: input.pincode,
    orderValuePaise: ruleSubtotal + shippingPaise,
  })
  // Payment rules (#150): the ways to pay a rule hides for this total, PIN code or basket.
  const hidden = hiddenPaymentMethods(input.methodRules, {
    orderValuePaise: ruleSubtotal + shippingPaise,
    pincode: input.pincode,
    productIds: cart.lines.flatMap((l) => l.productId ?? []),
  })
  const offered = offeredMethods(cart, methods).filter(
    (m) => !hidden.has(m.id) && !(input.abroad && m.id === 'cod'),
  )
  // Delivery options app: Express (any prepaid-only option) refuses cash on delivery.
  const optionPrepaid = rate?.delivery?.codAllowed === false
  const codBlocked =
    optionPrepaid ||
    (delivery?.ok === true && delivery.serviceable && !delivery.codAvailable) ||
    // Cash on delivery cannot collect what gift cards or store credit leave.
    ((giftCards.length > 0 || credit > 0) &&
      !coveredByCardsBefore(giftCards, discounted + shippingPaise - credit)) ||
    !codRule.allowed
  const pickedGone = !offered.some((m) => m.id === input.picked && !m.blocked)
  let payment =
    (input.picked === 'cod' && codBlocked) || pickedGone
      ? (offered.find((m) => !m.blocked && (m.id !== 'cod' || !codBlocked))?.id ?? input.picked)
      : input.picked
  // Standard's COD route can cost more than its prepaid one: paying on delivery charges that.
  const codShippingPaise = rate?.delivery?.codPricePaise ?? null
  // The order priced as paid with `id`: its payment fee and shipping, then gift cards and store
  // credit on what is due now (a deposit's later balance is not touched).
  const priceWith = (id: string) => {
    const adjustment = previewAdjustment(
      methods.find((m) => m.id === id),
      rate,
    )
    const { adjustmentPaise, totalPaise: goodsPaise } = applyPaymentAdjustment(
      discounted,
      adjustment,
    )
    const chargedShippingPaise =
      id === 'cod' && codShippingPaise !== null && !digitalOnly ? codShippingPaise : shippingPaise
    const totalPaise = goodsPaise + chargedShippingPaise
    const { rows: cardRows, duePaise: afterCards } = spendCards(giftCards, totalPaise)
    const storeCreditUsedPaise = Math.min(credit, Math.max(0, afterCards - input.laterPaise))
    const duePaise = afterCards - storeCreditUsedPaise
    const coveredByCards =
      (giftCards.length > 0 && afterCards === 0) ||
      (storeCreditUsedPaise > 0 && duePaise - input.laterPaise <= 0)
    return {
      adjustment,
      adjustmentPaise,
      totalPaise,
      cardRows,
      storeCreditUsedPaise,
      duePaise,
      coveredByCards,
    }
  }
  let priced = priceWith(payment)
  // Store credit or gift cards that pay it all leave nothing to collect on delivery: the order is
  // prepaid, so it takes the cheapest online way to pay they cover (no COD fee or COD route, and
  // no COD confirmation). Only a store with no online way to pay keeps COD here.
  if (payment === 'cod' && (giftCards.length > 0 || credit > 0)) {
    const prepaid = offered
      .filter((m) => m.id !== 'cod')
      .map((m) => ({ id: m.id, priced: priceWith(m.id) }))
      .filter((p) => p.priced.coveredByCards)
      .sort((a, b) => a.priced.totalPaise - b.priced.totalPaise)[0]
    if (prepaid) {
      payment = prepaid.id
      priced = prepaid.priced
    }
  }
  const {
    adjustment,
    adjustmentPaise,
    totalPaise,
    cardRows,
    storeCreditUsedPaise,
    duePaise,
    coveredByCards,
  } = priced
  const codExtraPaise = codShippingPaise === null ? 0 : codShippingPaise - shippingPaise
  const codNote =
    (giftCards.length > 0 || storeCreditUsedPaise > 0) && !coveredByCards
      ? giftCards.length > 0
        ? content.codWithGiftCard
        : storeCreditCheckoutContent.codNote
      : optionPrepaid
        ? appCopy.codPrepaidOnly(rate?.delivery?.optionName ?? '')
        : codRule.allowed
          ? codExtraPaise > 0 && rate?.delivery
            ? rate.delivery.codCarrier
              ? appCopy.codRoute(formatMoney(codExtraPaise), rate.delivery.codCarrier)
              : appCopy.codExtra(formatMoney(codExtraPaise))
            : null
          : codRule.reason === 'blocked_pincode'
            ? content.codRules.blockedPincode
            : content.codRules.overLimit(formatMoney(codRule.limitPaise ?? 0))
  return {
    digitalOnly,
    offered,
    payment,
    adjustment,
    adjustmentPaise,
    totalPaise,
    cardRows,
    duePaise,
    coveredByCards,
    storeCreditUsedPaise,
    payNowPaise: Math.max(0, duePaise - input.laterPaise),
    shortfallPaise: digitalOnly ? 0 : minimumOrderShortfall(settings, ruleSubtotal),
    codBlocked,
    codNote,
  }
}

/** The trust line's ways to pay, once each: "UPI · Cards · Cash on delivery". */
export function trustMethodNames(methods: CheckoutMethod[]): string[] {
  const names = methods.flatMap((m): string[] => {
    if (m.id === 'decentro') return [content.methods.upi]
    if (m.id === 'cod') return [content.methods.cod]
    if (m.id === 'snapmint' || m.id === 'velocity') return [content.onlineMethodNames.emi ?? '']
    if (m.id === 'razorpay' || m.id === 'cashfree') {
      return m.methods?.length
        ? m.methods.flatMap((id) => content.onlineMethodNames[id] ?? [])
        : [content.methods.upi, content.onlineMethodNames.card ?? '']
    }
    return []
  })
  return [...new Set(names.filter(Boolean))]
}

/** One line under the PIN code field: the promise, or why the address will not work. */
export function deliveryLine(s: CheckoutShipping | null, checking: boolean): string | null {
  if (checking) return content.delivery.checking
  const d = s?.delivery
  if (!d?.ok) return null
  if (!d.serviceable) return content.delivery.unserviceable(d.pincode)
  if (s?.rates.kind === 'none') {
    // A courier-calculated rate whose courier gave no price: not "we do not ship there".
    if (s.rates.courierUnavailable) return content.delivery.courierUnavailable
    // `abroadShipping`: no zone covers it, so it is the country nobody ships to.
    return d.provider === 'abroad'
      ? content.delivery.noRatesAbroad
      : content.delivery.noRates(d.pincode)
  }
  // Several rates carry their own dates on the options below.
  if (s?.rates.kind === 'rates' && s.rates.options.length > 1) return null
  const own = s?.rates.kind === 'rates' ? s.rates.options[0]?.dateRange : null
  const range = own ?? d.dateRange
  return range ? content.delivery.estimate(range) : null
}

/**
 * The last day the order should arrive, for the green line under the PIN code
 * ("Gurugram, Haryana · by Thu, 29 Oct"): the picked option's dates, else the courier's
 * for this PIN code. A range ("Tue, 27 Oct - Thu, 29 Oct") gives its end.
 */
export function deliveryBy(
  s: CheckoutShipping | null,
  rate: CheckoutRate | undefined,
): string | null {
  const d = s?.delivery
  if (!d?.ok || !d.serviceable || s?.rates.kind === 'none') return null
  const range = rate?.dateRange ?? d.dateRange
  if (!range) return null
  return range.split(' - ').pop()?.trim() || null
}

/**
 * The payment fee the order will carry: a rate's own COD fee replaces the
 * store's, as `placeOrder` does. Preview only; the server decides.
 */
function previewAdjustment(
  method: CheckoutMethod | undefined,
  rate: CheckoutRate | undefined,
): PaymentAdjustmentValue | undefined {
  if (method?.id !== 'cod' || rate?.codSurchargePaise == null) return method?.adjustment
  return { type: 'fixed', value: rate.codSurchargePaise, label: method.adjustment?.label }
}

/** The summary's shipping row: nothing to ship, not checked yet, or the picked rate. */
export function shippingRow(
  digitalOnly: boolean,
  s: CheckoutShipping | null,
  rate: CheckoutRate | undefined,
  /** Paying on delivery ships Standard's COD route at its own price (Delivery options app). */
  payment?: string,
  /** The parcel is insured: the row reads "Shipping · insured" (Figma 945:519), the price
   *  already includes it. */
  insured = false,
): ShippingRow | null {
  if (digitalOnly) return null
  if (s?.rates.kind === 'free') return { kind: 'price', paise: 0, name: null }
  if (!rate) return { kind: 'pending' }
  const cod = payment === 'cod' ? (rate.delivery?.codPricePaise ?? null) : null
  const name = insured && rate.delivery ? appCopy.insured : rate.name
  return { kind: 'price', paise: cod ?? rate.pricePaise, name }
}

/** The Pay button's amount and words, and the EMI line's monthly amount when the store offers EMI on it. */
export function payView(
  payNowPaise: number,
  o: {
    /** The older EMI hint's minimum; null when the store has none or uses the EMI app. */
    emiMinPaise: number | null
    /** EMI & pay later app: its offers, so this line and the payment step say the same amount. */
    emiOffers?: EmiOffersConfig | null | undefined
    coveredByCards: boolean
    cod: boolean
    placeOrder: string
    /** Markets: the amount as the way to pay charges it ($44.55); rupees when unset. */
    format?: ((paise: number) => string) | undefined
  },
): { payNow: string; emiMonthly: string | null; payLabel: string } {
  const payNow = (o.format ?? formatPaise)(payNowPaise)
  const offer = emiOfferFor(o.emiOffers ?? null, payNowPaise)
  const emiMonthly = offer
    ? formatPaise(offer.monthlyPaise)
    : o.emiMinPaise !== null && payNowPaise >= o.emiMinPaise && payNowPaise > 0
      ? formatPaise(lowestEmiPaise(payNowPaise))
      : null
  const payLabel = o.coveredByCards
    ? o.placeOrder
    : o.cod
      ? content.placeOrderAmount(payNow)
      : content.pay(payNow)
  return { payNow, emiMonthly, payLabel }
}

/** The ways to pay without the ones checkout said it cannot offer now (a refused gateway). */
export const withoutUnavailable = (
  methods: CheckoutMethod[],
  unavailable: readonly string[],
): CheckoutMethod[] =>
  unavailable.length ? methods.filter((m) => !unavailable.includes(m.id)) : methods

/** The gateways a checkout result says are unavailable; null when it says none. */
export const unavailableOf = (r: CheckoutResult): string[] | null =>
  r && 'unavailable' in r && r.unavailable?.length ? r.unavailable : null
