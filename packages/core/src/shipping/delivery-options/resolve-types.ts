/** SOURCE OF TRUTH: the delivery options engine's input and output shapes — WHAT: what `resolveDeliveryOptions` takes (config, cart, courier answers, zone rates, calendar) and returns (cards, picks, prices, the trace) / WHY: checkout, place order, booking and Try a PIN all read these. Pure types. */
import type { DispatchPolicy } from '@commerce/shipping'
import type { ShippingRateOption } from '../rates'
import type { DeliveryConfig, DeliveryOption } from './config'
import type { ProviderAnswer, Route } from './routes'
import type { CartItemFacts } from './rules'

export type ZoneQuote =
  | { kind: 'not_configured' }
  | { kind: 'no_rates' }
  | { kind: 'rates'; options: ShippingRateOption[] }

export type ResolveInput = {
  config: DeliveryConfig
  cart: { valuePaise: number; weightGrams: number; items: readonly CartItemFacts[] }
  /**
   * The whole order's value, when `cart` is one of its parcels (a cart shipping from two
   * locations): free-above and insure-above read it, insurance is priced on the parcel's own.
   * Omitted: `cart.valuePaise`.
   */
  orderValuePaise?: number | undefined
  answers: readonly ProviderAnswer[]
  /** The store's zone rates for this address: the `zone` price and the Standard backup. */
  zone: ZoneQuote
  policy: DispatchPolicy & {
    defaultMinTransitDays: number
    defaultMaxTransitDays: number
    codAllowed: boolean
    /** Connected courier apps the merchant switched off (`toShippingPolicy`): never asked. */
    couriersOff?: readonly string[] | undefined
  }
  now: Date
  /**
   * The shopper's "Insure this parcel" tick: true ticked, false unticked, omitted: the option's
   * own default (`insurance.default`). Never overrides a rule that requires insurance.
   */
  insure?: boolean | undefined
  /** Older callers: true is `insure: false`. `insure` wins when both are given. */
  declineInsurance?: boolean | undefined
}

/** Why a route did not back an option. */
export type DropReason =
  | 'not_allowed'
  | 'wrong_speed'
  | 'rule'
  | 'disabled'
  | 'not_serviceable'
  | 'no_price'
  | 'no_insurance'
  | 'no_cod'
  | 'over_max_eta'

export type RouteSummary = Pick<
  Route,
  | 'key'
  | 'providerId'
  | 'providerLabel'
  | 'channel'
  | 'carrierKey'
  | 'carrier'
  | 'showCarrier'
  | 'serviceId'
  | 'serviceLabel'
  | 'speed'
  | 'source'
>

export type PricedRoute = {
  route: RouteSummary
  /** What the shopper pays for shipping on this route. */
  pricePaise: number
  /** Before free-above: struck through when the option is free. */
  listPricePaise: number
  /** What the route quoted (before markup and insurance), for margin. */
  courierCostPaise: number
  markupPaise: number
  /** Insurance charged; null when the route's insurance rate is unknown (charged as ₹0). */
  insurancePaise: number | null
  insured: boolean
  /** Priced from the Shipping rate: that rate before insurance and rounding, so a split cart
   *  counts the rate once without the ₹10 rounding of each parcel. Absent otherwise. */
  zoneRatePaise?: number | null | undefined
  earliest: string | null
  latest: string | null
  /** True when the dates come from the store's usual transit days, not the courier. */
  etaEstimated: boolean
  /** A courier list card: what it costs when the shopper pays on delivery (its own COD
   *  charge on top); null: this courier takes no cash on delivery. Absent on other routes. */
  codPricePaise?: number | null | undefined
  /** The option shows the courier's COD charge as its own line (`cod.fee: 'separate'`): that
   *  charge on cash on delivery, the delivery price staying the prepaid one. Null or absent:
   *  none (or it is in the price). */
  codFeePaise?: number | null | undefined
}

export type WhyPicked =
  | { kind: 'cheapest' }
  | { kind: 'fastest' }
  | { kind: 'prefer_direct'; withinPaise: number }
  /** `forced`: the rule's `forceRoute`; the route carries the option at the option's price. */
  | { kind: 'rule_default'; ruleId: string; ruleName: string; forced?: boolean | undefined }
  | { kind: 'backup' }

export type ResolvedOption = {
  optionId: string
  name: string
  description: string | null
  /** "Express · Blue Dart"; just the option's name on backup. */
  title: string
  speed: DeliveryOption['speed']
  source: 'live' | 'cache' | 'backup'
  /** The route the card shows; null on backup (zone rate, no route saved). */
  pick: PricedRoute | null
  pickedBy: 'strategy' | `rule:${string}` | 'backup'
  why: WhyPicked
  /** Sub-choices when a rule allows alternatives: the pick first. Empty: no choice. */
  choices: PricedRoute[]
  /** `list`: checkout draws each choice as its own card (the option's Couriers setting). */
  layout: 'one' | 'list'
  /**
   * A list whose other couriers cost their own full price (`couriers.extra: 'full'` or `'own'`): checkout
   * shows each card's price, not "+ ₹X" over the first. Absent: the difference.
   */
  fullPrices?: boolean | undefined
  pricePaise: number
  listPricePaise: number
  earliest: string | null
  latest: string | null
  etaEstimated: boolean
  /** Express (and any prepaid-only option) refuses cash on delivery. */
  codAllowed: boolean
  /** Standard picked again with "COD needed": what the order books and charges on COD. */
  cod: PricedRoute | null
  insurance: {
    /**
     * Show the "Insure this parcel" tick: offered for this order value, not required by a rule,
     * a route that insures can carry it, and insurance costs more than ₹0 (a route with no
     * insurance rate shows no tick).
     */
    offered: boolean
    required: boolean
    on: boolean
    /** What insurance itself costs on the insured pick; null when the rate is not filled in. */
    pricePaise: number | null
    /**
     * What the tick changes the card's price by (insured price less uninsured, after the ₹10
     * rounding): the "+₹X" beside the tick. Null when the tick is not offered.
     */
    extraPaise?: number | null | undefined
  }
  /** On backup, the zone rate charged. */
  backupRate: ShippingRateOption | null
  /**
   * A split cart whose parcels share no courier choice (a cart split by product rules, owner
   * 21 Nov 2026): each parcel's own card for this option, in parcel order, so the shopper picks
   * a courier per parcel (`DeliveryChoice.parcelRouteKeys`). The card's price is their sum.
   * Absent: one parcel, or the sub-choices above cover every parcel.
   */
  parcelOptions?: ResolvedOption[] | undefined
}

export type TraceRoute = {
  key: string
  carrier: string
  providerLabel: string
  channel: Route['channel']
  serviceLabel: string
  speed: Route['speed']
  costPaise: number | null
  insurancePaise: number | null
  latest: string | null
  etaEstimated: boolean
  codAvailable: boolean | null
  insures: boolean
  source: Route['source']
  ms: number | null
  dropped: DropReason | null
}

export type OptionTrace = {
  optionId: string
  name: string
  rulesApplied: Array<{ id: string; name: string }>
  rulesOverruled: Array<{ id: string; name: string }>
  routes: TraceRoute[]
  winner: string | null
  why: WhyPicked | null
  /** Shown as "hidden: …" in Try a PIN. */
  hidden:
    | 'no_route'
    | 'couriers_down'
    | 'no_zone_rate'
    | 'disabled'
    | 'list_layout'
    /** Fixed options: Express's pick would not arrive earlier than Standard's. */
    | 'not_faster'
    | null
}

export type DeliveryResolveResult = {
  /** `unserviceable`: every route truly said no. `none`: nothing to show (use zone rates). */
  status: 'options' | 'unserviceable' | 'none'
  options: ResolvedOption[]
  /**
   * A cart priced as several parcels (`resolveParcelDeliveries`): each parcel's own result, in
   * parcel order, so the order can save the courier quoted for every parcel. Absent: one parcel.
   */
  parcels?: DeliveryResolveResult[] | undefined
  trace: {
    options: OptionTrace[]
    providers: Array<
      Pick<
        ProviderAnswer,
        | 'providerId'
        | 'providerLabel'
        | 'status'
        | 'source'
        | 'ms'
        | 'error'
        | 'serviceable'
        | 'notServed'
      >
    >
  }
}
