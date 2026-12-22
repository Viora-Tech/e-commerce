/** SOURCE OF TRUTH: computeOrderProfit, PROFIT_FORMULA, ProfitCostSettingsSchema,
 *   parseProfitCosts, withProfitCosts, allocateProfit, paymentFee, methodRateIdOf,
 *   STANDARD_METHOD_FEES, FEE_TABLE_GATEWAYS, feeTableOf, gatewayMethodRate,
 *   unitsBackInStock, refundedOnRecord, isForeignPayment, settledBaseOf, conversionDifference,
 *   paymentReceived, keptPaise
 * WHAT:  What an order actually earned, and the fee rates the merchant pays that it needs.
 *        Pure, no database: safe for client components (`@commerce/core/profit`).
 * WHY:   Margin is what a merchant decides prices and ads on. Shopify cannot show it for
 *        imported goods because it has no landed cost; we do (inventory/landed-cost.ts).
 *        PROFIT_FORMULA, all integer paise:
 *          net sales   = what the shopper keeps paid, without the GST inside it
 *                        (kept × (total − GST) ÷ total, rounded half up). Kept is the order
 *                        total less refunds; when the money taken is known (a cancelled or
 *                        RTO'd order, or one paid for more than its total, e.g. edited down
 *                        after payment) it is that money less refunds, never more than the
 *                        total. A refund is taken off once, from what was actually paid.
 *                        Refunds are our refund rows plus what Shopify refunded before import
 *                        (`import_meta.refundedPaise`); an order marked fully refunded with
 *                        less on record counts everything taken as refunded (refundedOnRecord)
 *                        An Indian (domestic GST) order with no GST saved (imported from
 *                        Shopify, or placed before Charge GST was on) still sold at prices
 *                        with GST inside: profit-service works it out from each line's GST
 *                        rate (profit-gst.ts) and flags it (gstEstimated)
 *                        A replacement order ("Mark as replacement", order/replacement.ts)
 *                        counts only its new money: kept less `carriedOverPaise`, the part paid
 *                        with the replaced order's money, which that order already counts
 *          + company credit = what the supplier credited for the faulty item a replacement order
 *                        replaces (`supplierCreditPaise`); 0 on every other order
 *          − goods     = each unit's cost at sale (`order_line.cost_at_sale_paise`, the
 *                        weighted average landed cost when it sold) for units not put back
 *                        in stock after a return. A cancelled order that never shipped (no
 *                        live consignment, and no record of shipping outside the app) counts
 *                        none: cancelling released its stock, so no goods left. A cancelled
 *                        order that did ship (a live consignment, or none booked here but the
 *                        order marked shipped, e.g. a Shopify import) counts the units that
 *                        went out and were not put back in stock (unitsBackInStock): a unit
 *                        that came back but was not restocked is a loss. Its courier, packing
 *                        and the gateway's kept fee count too; with a full refund, net sales 0
 *          − packing   = each parcel's box (order/profit-estimates.ts, PARCEL_COSTS)
 *          − courier   = what the courier charged per live consignment, else a cautious
 *                        estimate per parcel (PARCEL_COSTS)
 *          − messages  = the store's message charge (`messagePerShipmentPaise`, ₹7 out of the
 *                        box) per live consignment, the ones whose courier charge counts
 *                        (cancelled consignments skipped): what couriers bill for tracking
 *                        WhatsApp/SMS on each parcel. No consignment, nothing
 *          − insurance = the shipping insurance each live consignment was booked with,
 *                        before GST like the courier charge (PARCEL_COSTS)
 *          − fees      = what the gateway kept, per payment (paymentFee):
 *                        1. actual: `payment.fee_paise`, the gateway's own figure;
 *                        2. else that gateway's own rate for how the shopper paid
 *                           (`gatewayMethodFees`, one card per gateway: Razorpay, Cashfree,
 *                           PhonePe, Snapmint; `payment.method_detail` → methodRateIdOf);
 *                        3. else, for Razorpay and Cashfree with no table of their own, the
 *                           older shared rate for how the shopper paid (`methodFees`);
 *                        4. else the store's flat rate for that gateway (`gatewayFees`);
 *                        cash on delivery pays the courier's COD fee on the cash collected.
 *                        Rates are before GST and 18% GST is added, as gateways bill it. The
 *                        GST on a fee is left out when the store can claim it back (a regular
 *                        GST registration), the same way net sales leave out GST
 *                        A payment in another currency is priced on what the gateway
 *                        converted it to (`payment.settled_base_paise`) when known, else on our
 *                        rupee book figure, at the card's international rate (international_card)
 *          − conversion= a payment in another currency: our rupee book figure less what the
 *                        gateway converted it to at its own rate (`settled_base_paise`), the
 *                        money that never arrived (a better rate makes it negative, a gain).
 *                        Not known yet: 0, flagged conversionEstimated, so profit is "at least"
 *          − RTO       = what couriers charged to bring undelivered parcels back
 *          = profit.   Packing and delivery are estimated cautiously until known (a floor:
 *                      "at least"); anything else unknown counts as zero and is flagged.
 * WHERE: order/profit-service.ts loads the facts; the order page's Profit card and the
 *        Profit reports (Analytics) show the result.
 */
import { z } from 'zod'
import {
  type AppsSettings,
  appSettingsOf,
  parseAppsSettings,
  withAppSettings,
} from '../apps/settings'
import { DEFAULT_DELIVERY_PAISE, type ParcelCost } from './profit-estimates'

export * from './profit-estimates'

/** The message charge per consignment until the store sets its own: ₹7. */
export const DEFAULT_MESSAGE_PER_SHIPMENT_PAISE = 700
export * from './profit-gst'

/** A rate the store pays on money it takes: basis points of the amount plus a fixed sum. */
export const FeeRateSchema = z.object({
  /** 236 = 2.36%. */
  percentBps: z.number().int().min(0).max(10_000).default(0),
  fixedPaise: z.number().int().min(0).max(10_000_00).default(0),
})
export type FeeRate = z.infer<typeof FeeRateSchema>

/** GST on a gateway's or courier's fee: 18%. Rates are typed before it, as gateways quote them. */
export const FEE_GST_BPS = 1_800

/** How a shopper paid, as Settings › Costs for profit prices it. */
export const METHOD_RATE_IDS = [
  'upi',
  'rupay_debit',
  'debit_card',
  'credit_card',
  'international_card',
  'corporate_card',
  'netbanking',
  'wallet',
  'emi',
  'pay_later',
] as const
export type MethodRateId = (typeof METHOD_RATE_IDS)[number]

const pct = (percentBps: number): FeeRate => ({ percentBps, fixedPaise: 0 })

/**
 * Razorpay's published standard rates, before 18% GST (https://razorpay.com/pricing/, read
 * 11 October 2026): 2% on every domestic method, 2.15% on corporate / business credit cards,
 * up to 3% on international cards, no fixed fee. Only a starting point: plans differ, so the
 * merchant checks theirs. Used until the store saves its own rates.
 */
export const STANDARD_METHOD_FEES: Record<MethodRateId, FeeRate> = {
  upi: pct(200),
  rupay_debit: pct(200),
  debit_card: pct(200),
  credit_card: pct(200),
  international_card: pct(300),
  corporate_card: pct(215),
  netbanking: pct(200),
  wallet: pct(200),
  emi: pct(200),
  pay_later: pct(200),
}

/** Gateways whose payments are priced by method; any other gateway uses its own rate. */
export const METHOD_RATE_GATEWAYS = new Set(['razorpay', 'razorpay_upi', 'cashfree'])

/** Pay-later lenders' one row (Snapmint, Velocity): a flat share of every payment, however paid. */
export const ALL_METHODS_RATE_ID = 'all'
export const GATEWAY_RATE_IDS = [...METHOD_RATE_IDS, ALL_METHODS_RATE_ID] as const
export type GatewayRateId = (typeof GATEWAY_RATE_IDS)[number]

/**
 * Gateways with their own fee card (Settings › Costs for profit) and the rows each shows, in
 * order. Each gateway charges its own rates, so each keeps its own table.
 */
export const FEE_TABLE_GATEWAYS: Record<string, readonly GatewayRateId[]> = {
  razorpay: METHOD_RATE_IDS,
  cashfree: METHOD_RATE_IDS,
  phonepe: ['upi', 'credit_card', 'debit_card', 'wallet'],
  snapmint: [ALL_METHODS_RATE_ID],
  velocity: [ALL_METHODS_RATE_ID],
}

/** The fee card a payment's gateway uses: Razorpay UPI QR shares Razorpay's; null for none. */
export function feeTableOf(provider: string): string | null {
  const id = provider === 'razorpay_upi' ? 'razorpay' : provider
  return id in FEE_TABLE_GATEWAYS ? id : null
}

/** `payment.method_detail`, as the adapters write it (@commerce/payments PaymentMethodDetail). */
export const PaymentMethodDetailSchema = z.object({
  kind: z.enum(['upi', 'card', 'netbanking', 'wallet', 'emi', 'cardless_emi', 'paylater', 'other']),
  cardType: z.enum(['credit', 'debit', 'prepaid']).optional(),
  network: z.string().max(40).optional(),
  international: z.boolean().optional(),
  corporate: z.boolean().optional(),
  provider: z.string().max(120).optional(),
})
export type PaymentMethodDetail = z.infer<typeof PaymentMethodDetailSchema>

/** A stored method detail, or null when there is none or it does not parse. */
export function parseMethodDetail(raw: unknown): PaymentMethodDetail | null {
  const r = PaymentMethodDetailSchema.safeParse(raw)
  return r.success ? r.data : null
}

/**
 * Which rate prices this way of paying. International beats corporate (Amex, Diners and
 * business cards), which beats the card type; null when the gateway did not say enough.
 */
export function methodRateIdOf(m: PaymentMethodDetail | null): MethodRateId | null {
  if (!m) return null
  switch (m.kind) {
    case 'upi':
      return 'upi'
    case 'netbanking':
      return 'netbanking'
    case 'wallet':
      return 'wallet'
    case 'emi':
    case 'cardless_emi':
      return 'emi'
    case 'paylater':
      return 'pay_later'
    case 'card': {
      if (m.international) return 'international_card'
      if (m.corporate || m.network === 'amex' || m.network === 'diners') return 'corporate_card'
      if (m.cardType === 'debit' || m.cardType === 'prepaid') {
        return m.network === 'rupay' && m.cardType === 'debit' ? 'rupay_debit' : 'debit_card'
      }
      return m.cardType === 'credit' ? 'credit_card' : null
    }
    default:
      return null
  }
}

/**
 * Settings › Costs for profit, all before GST. `gatewayMethodFees`: each gateway's own rates
 * by how the shopper paid (FEE_TABLE_GATEWAYS; Snapmint has one `all` rate). `methodFees`: the
 * older shared table by how the shopper paid, still used for Razorpay and Cashfree payments when
 * that gateway has no table of its own; missing from a saved store, Razorpay's standard rates. `gatewayFees` by gateway id: when the way of paying is not known,
 * and for other gateways. `codFee`: what the courier keeps for collecting cash on delivery.
 */
export const ProfitCostSettingsSchema = z.object({
  methodFees: z
    .partialRecord(z.enum(METHOD_RATE_IDS), FeeRateSchema)
    .default(() => ({ ...STANDARD_METHOD_FEES })),
  gatewayMethodFees: z
    .record(z.string().min(1).max(40), z.partialRecord(z.enum(GATEWAY_RATE_IDS), FeeRateSchema))
    .default({}),
  gatewayFees: z.record(z.string().min(1).max(40), FeeRateSchema).default({}),
  codFee: FeeRateSchema.nullable().default(null),
  /**
   * What a parcel's delivery is estimated at when no real charge to its state is on record in
   * the last 60 days (order/profit-estimates.ts). Before GST when the store is registered.
   */
  defaultDeliveryPaise: z.number().int().min(0).max(10_000_00).default(DEFAULT_DELIVERY_PAISE),
  /**
   * What couriers (Shiprocket, Delhivery, RapidShyp) charge for the tracking WhatsApp/SMS
   * messages on each consignment, counted once per live consignment (PROFIT_FORMULA, messages).
   */
  messagePerShipmentPaise: z
    .number()
    .int()
    .min(0)
    .max(1_000_00)
    .default(DEFAULT_MESSAGE_PER_SHIPMENT_PAISE),
})
export type ProfitCostSettings = z.infer<typeof ProfitCostSettingsSchema>

export const defaultProfitCosts: ProfitCostSettings = ProfitCostSettingsSchema.parse({})

/** The core plugin's slot in `store.apps.settings`, beside its `tax` switches. */
const CORE_KEY = 'core'
const CoreEntrySchema = z.object({ profit: z.unknown().optional() }).catchall(z.unknown())

/** Profit cost rates from a raw `store.apps` blob; anything missing reads as none set. */
export function parseProfitCosts(appsRaw: unknown): ProfitCostSettings {
  const entry = CoreEntrySchema.safeParse(appSettingsOf(parseAppsSettings(appsRaw), CORE_KEY))
  const costs = ProfitCostSettingsSchema.safeParse(entry.success ? (entry.data.profit ?? {}) : {})
  return costs.success ? costs.data : defaultProfitCosts
}

/** `store.apps` with the profit cost rates replaced; every other entry is kept. */
export function withProfitCosts(appsRaw: unknown, profit: ProfitCostSettings): AppsSettings {
  const apps = parseAppsSettings(appsRaw)
  const entry = CoreEntrySchema.safeParse(appSettingsOf(apps, CORE_KEY))
  return withAppSettings(apps, CORE_KEY, { ...(entry.success ? entry.data : {}), profit })
}

/** Payment methods that take no fee here: gift cards, store credit and money paid straight to the merchant. */
export const FEE_FREE_METHODS = new Set(['gift_card', 'store_credit', 'manual'])

/** `amount × rate`, half up, plus the fixed part; nothing on nothing. */
export function feeOn(amountPaise: number, rate: FeeRate): number {
  if (amountPaise <= 0) return 0
  return Math.round((amountPaise * rate.percentBps) / 10_000) + rate.fixedPaise
}

export type ProfitLine = {
  quantity: number
  /**
   * Units of this line back in stock (not, in the end, sold): what returns put back, and on a
   * cancelled order every unit that did not go out (unitsBackInStock).
   */
  restockedQuantity: number
  costAtSalePaise: number | null
  costEstimated: boolean
  giftCard: boolean
}

/**
 * Units of a line that are back in stock, so not sold (PROFIT_FORMULA, goods). An order that
 * was not cancelled: what returns put back. A cancelled order that never shipped: all of them
 * (cancelling released the stock). A cancelled order that shipped: everything but the units
 * that went out (`shippedUnits`, all of them when not known) and were not put back by a return;
 * units still unpacked at the cancel were released back to stock.
 */
export function unitsBackInStock(input: {
  quantity: number
  returnedToStock: number
  cancelled: boolean
  /** Any live consignment (own or shared box), or the order was shipped outside the app. */
  shipped: boolean
  /** Units of this line that went out (its fulfilled quantity); left out, all of them. */
  shippedUnits?: number | undefined
}): number {
  const quantity = Math.max(0, input.quantity)
  const returned = Math.max(0, input.returnedToStock)
  if (!input.cancelled) return Math.min(quantity, returned)
  if (!input.shipped) return quantity
  const out = Math.min(quantity, Math.max(0, input.shippedUnits ?? quantity))
  return quantity - Math.max(0, out - returned)
}

/**
 * The refunds an order counts (PROFIT_FORMULA, net sales): our refund rows plus what was
 * refunded before import, and, when the order is marked fully refunded but less is on record
 * (refunded by hand, outside the app), everything taken.
 */
export function refundedOnRecord(input: {
  refundRowsPaise: number
  importedRefundPaise: number | null
  fullyRefunded: boolean
  takenPaise: number
}): number {
  const recorded = Math.max(0, input.refundRowsPaise) + Math.max(0, input.importedRefundPaise ?? 0)
  return input.fullyRefunded ? Math.max(recorded, Math.max(0, input.takenPaise)) : recorded
}

export type ProfitPayment = {
  provider: string
  /** Captured and kept (refunds are taken off net sales, not here). */
  amountPaise: number
  /** What the gateway reported it kept, GST included; null when it has not yet. */
  feePaise: number | null
  /** The GST inside `feePaise`. */
  feeTaxPaise: number | null
  method: PaymentMethodDetail | null
  /** ISO code the shopper paid in; left out or INR for rupees. */
  currency?: string | undefined
  /**
   * In another currency: what the gateway converted the payment to in rupees, at its own rate
   * (`payment.settled_base_paise`); null until the gateway says.
   */
  settledBasePaise?: number | null | undefined
}

/** The shopper paid in a currency other than the store's rupees. */
export function isForeignPayment(p: Pick<ProfitPayment, 'currency'>): boolean {
  return Boolean(p.currency && p.currency.toUpperCase() !== 'INR')
}

/**
 * The rupees a payment really brought in before fees: for a payment in another currency the
 * gateway's converted figure when it has said, else our book figure (estimated); for rupees,
 * the book figure.
 */
export function settledBaseOf(
  p: Pick<ProfitPayment, 'amountPaise' | 'currency' | 'settledBasePaise'>,
): { paise: number; estimated: boolean } {
  if (!isForeignPayment(p)) return { paise: p.amountPaise, estimated: false }
  const settled = p.settledBasePaise
  return typeof settled === 'number' && settled > 0
    ? { paise: settled, estimated: false }
    : { paise: p.amountPaise, estimated: true }
}

/**
 * PROFIT_FORMULA, conversion: what a payment in another currency lost (or, negative, gained)
 * between our rupee book figure and the gateway's converted amount. 0 for rupees and until the
 * gateway says.
 */
export function conversionDifference(
  p: Pick<ProfitPayment, 'provider' | 'amountPaise' | 'currency' | 'settledBasePaise'>,
): number {
  if (FEE_FREE_METHODS.has(p.provider) || p.amountPaise <= 0) return 0
  const base = settledBaseOf(p)
  return base.estimated || !isForeignPayment(p) ? 0 : p.amountPaise - base.paise
}

/** Where a payment's fee came from: the gateway, a rate, nowhere (no rate), or none due. */
export type FeeSource = 'actual' | 'rate' | 'missing' | 'none'

/** One payment's fee as profit counts it (PROFIT_FORMULA, fees). */
/**
 * The rate for how the shopper paid, before the gateway's flat rate: the gateway's own table
 * when it has one (Snapmint's `all` row covers every payment), else, for Razorpay and Cashfree
 * only, the older shared `methodFees`. Undefined when neither prices it.
 */
export function gatewayMethodRate(
  p: Pick<ProfitPayment, 'provider' | 'method' | 'currency'>,
  costs: ProfitCostSettings,
): FeeRate | undefined {
  // Paid in another currency: gateways price it as an international payment, whatever card.
  const foreign = isForeignPayment(p)
  const methodId = methodRateIdOf(p.method)
  const tableId = feeTableOf(p.provider)
  const table = tableId ? costs.gatewayMethodFees[tableId] : undefined
  if (table) {
    return (
      table[ALL_METHODS_RATE_ID] ??
      (foreign ? table.international_card : undefined) ??
      (methodId ? table[methodId] : undefined)
    )
  }
  if (foreign && METHOD_RATE_GATEWAYS.has(p.provider)) {
    return (
      costs.methodFees.international_card ?? (methodId ? costs.methodFees[methodId] : undefined)
    )
  }
  if (!METHOD_RATE_GATEWAYS.has(p.provider) || !methodId) return undefined
  return costs.methodFees[methodId]
}

export function paymentFee(
  p: ProfitPayment,
  costs: ProfitCostSettings,
  gstClaimable: boolean,
): { paise: number; source: FeeSource } {
  if (FEE_FREE_METHODS.has(p.provider) || p.amountPaise <= 0) return { paise: 0, source: 'none' }
  if (p.feePaise !== null) {
    const fee = Math.max(0, p.feePaise)
    const tax = Math.min(fee, Math.max(0, p.feeTaxPaise ?? 0))
    return { paise: gstClaimable ? fee - tax : fee, source: 'actual' }
  }
  const rate =
    p.provider === 'cod'
      ? costs.codFee
      : (gatewayMethodRate(p, costs) ?? costs.gatewayFees[p.provider])
  if (!rate) return { paise: 0, source: 'missing' }
  const beforeGst = feeOn(settledBaseOf(p).paise, rate)
  const gst = Math.round((beforeGst * FEE_GST_BPS) / 10_000)
  return { paise: gstClaimable ? beforeGst : beforeGst + gst, source: 'rate' }
}

export type ProfitInput = {
  totalPaise: number
  taxPaise: number
  /** `taxPaise` was not saved on the order but worked out from the lines' GST rates. */
  gstEstimated?: boolean
  refundedPaise: number
  /**
   * Money actually taken (before refunds), for an order that will not be paid in full (cancelled,
   * or sent back undelivered) or one paid for more than its total (edited down after payment):
   * its net sales come from this less refunds, capped at the total. Null otherwise.
   */
  collectedPaise: number | null
  lines: readonly ProfitLine[]
  /** Each parcel's packing and delivery (order/profit-estimates.ts parcelCost). */
  parcels: readonly ParcelCost[]
  payments: readonly ProfitPayment[]
  /** What couriers charged for RTOs on this order. */
  rtoPaise: number
  costs: ProfitCostSettings
  /** The store can claim back GST on fees (a regular GST registration). */
  feeGstClaimable: boolean
  /**
   * On a replacement order, how much of its total is the replaced order's money
   * (`order.carried_over_paise`); null or missing on every other order.
   */
  carriedOverPaise?: number | null | undefined
  /** On a replacement order, what the company credited for the faulty item. */
  supplierCreditPaise?: number | undefined
}

export type OrderProfit = {
  /** Can be below zero on a replacement order that gave back more than its new money. */
  netSalesPaise: number
  /** The part of the order paid with the replaced order's money, not in net sales. 0 otherwise. */
  carriedOverPaise: number
  /** The company's credit for the faulty item, added to the profit. 0 when none. */
  supplierCreditPaise: number
  goodsPaise: number
  packingPaise: number
  courierPaise: number
  /** The message charge for each live consignment (couriers' tracking WhatsApp/SMS). */
  messagesPaise: number
  /** Shipping insurance paid at booking, before GST. */
  insurancePaise: number
  feesPaise: number
  /**
   * Payments in another currency: our rupee book figure less what the gateway converted them to
   * (PROFIT_FORMULA, conversion); negative is a gain. 0 when none, or not known yet.
   */
  conversionPaise: number
  rtoPaise: number
  profitPaise: number
  /** Profit as basis points of net sales; null with no net sales. */
  marginBps: number | null
  /**
   * Payment fees as the gateway reported them, estimated from the store's rates, a mix of the
   * two, or null when no payment took a fee.
   */
  feeSource: 'actual' | 'estimated' | 'mixed' | null
  /**
   * Some part will still change when the real figure arrives (packing, delivery or a payment
   * fee), so the profit is a floor: at least this much, from the costs entered.
   */
  estimated: boolean
  /** Why the figure may be off, in the merchant's terms. */
  flags: {
    /** Some units' cost was filled in after the sale from the cost then. */
    costEstimated: boolean
    /** Some goods had no cost at all: they count as free. */
    costMissing: boolean
    /** A consignment's courier charge is not known and could not be estimated. */
    courierMissing: boolean
    /** Some delivery is estimated until the courier's charge is known. */
    courierEstimated: boolean
    /**
     * A parcel abroad had no courier quote and no real charge abroad to estimate from, so its
     * delivery is the store's domestic default (order #2575).
     */
    courierDefaultAbroad: boolean
    /** Some packing is the box's cost now, not a snapshot from when it was packed. */
    packingEstimated: boolean
    /** A parcel's box has no cost set (or the store has no boxes): packing counts as ₹0. */
    packingMissing: boolean
    /** A payment's fee came from the store's rate, not the gateway. */
    feeFromRate: boolean
    /** A payment's method has no rate set and the gateway reported no fee. */
    feeMissing: boolean
    /** The order saved no GST, so the GST inside its price is worked out from the GST rates. */
    gstEstimated: boolean
    /**
     * A payment in another currency whose converted rupee amount the gateway has not reported
     * yet: counted at our book figure, so the exchange difference is not in the profit yet.
     */
    conversionEstimated: boolean
  }
}

/**
 * What the shopper keeps paid on an order, GST included (PROFIT_FORMULA, net sales). Refunds come
 * off what was actually taken, then capped at the total: an order edited down after payment
 * refunds the difference, which must not also come off the lower total.
 */
export function keptPaise(
  input: Pick<ProfitInput, 'totalPaise' | 'refundedPaise' | 'collectedPaise'>,
): number {
  const total = Math.max(0, input.totalPaise)
  const refunded = Math.max(0, input.refundedPaise)
  return input.collectedPaise === null
    ? Math.max(0, total - refunded)
    : Math.min(total, Math.max(0, input.collectedPaise - refunded))
}

/** PROFIT_FORMULA as a pure function: see the header. */
export function computeOrderProfit(input: ProfitInput): OrderProfit {
  const total = Math.max(0, input.totalPaise)
  const carriedOverPaise = Math.max(0, input.carriedOverPaise ?? 0)
  const supplierCreditPaise = Math.max(0, input.supplierCreditPaise ?? 0)
  const kept = keptPaise(input) - carriedOverPaise
  const exGst = Math.max(0, total - Math.max(0, input.taxPaise))
  const netSalesPaise = total > 0 ? Math.round((kept * exGst) / total) : 0

  let goodsPaise = 0
  let costEstimated = false
  let costMissing = false
  for (const l of input.lines) {
    if (l.giftCard) continue
    const sold = Math.max(0, l.quantity - Math.max(0, l.restockedQuantity))
    if (sold === 0) continue
    if (l.costAtSalePaise === null) {
      costMissing = true
      continue
    }
    goodsPaise += sold * l.costAtSalePaise
    costEstimated ||= l.costEstimated
  }

  let packingPaise = 0
  let courierPaise = 0
  let insurancePaise = 0
  let courierEstimated = false
  let courierDefaultAbroad = false
  let packingEstimated = false
  let packingMissing = false
  let liveShipments = 0
  for (const p of input.parcels) {
    packingPaise += Math.max(0, p.packingPaise)
    courierPaise += Math.max(0, p.courierPaise)
    insurancePaise += Math.max(0, p.insurancePaise ?? 0)
    liveShipments += Math.max(0, p.liveShipments ?? 0)
    courierEstimated ||= p.courierEstimated
    courierDefaultAbroad ||= p.deliveryDefaultAbroad === true
    packingEstimated ||= p.packingEstimated
    packingMissing ||= p.packingMissing
  }

  let feesPaise = 0
  let conversionPaise = 0
  let feeActual = false
  let feeFromRate = false
  let feeMissing = false
  let conversionEstimated = false
  for (const p of input.payments) {
    const fee = paymentFee(p, input.costs, input.feeGstClaimable)
    feesPaise += fee.paise
    feeActual ||= fee.source === 'actual'
    feeFromRate ||= fee.source === 'rate'
    feeMissing ||= fee.source === 'missing'
    conversionPaise += conversionDifference(p)
    conversionEstimated ||=
      !FEE_FREE_METHODS.has(p.provider) && p.amountPaise > 0 && settledBaseOf(p).estimated
  }
  const estimated = feeFromRate || feeMissing

  const rtoPaise = Math.max(0, input.rtoPaise)
  const messagesPaise = liveShipments * Math.max(0, input.costs.messagePerShipmentPaise)
  const profitPaise =
    netSalesPaise +
    supplierCreditPaise -
    goodsPaise -
    packingPaise -
    courierPaise -
    messagesPaise -
    insurancePaise -
    feesPaise -
    conversionPaise -
    rtoPaise
  return {
    netSalesPaise,
    carriedOverPaise,
    supplierCreditPaise,
    goodsPaise,
    packingPaise,
    courierPaise,
    messagesPaise,
    insurancePaise,
    feesPaise,
    conversionPaise,
    rtoPaise,
    profitPaise,
    marginBps: netSalesPaise > 0 ? Math.round((profitPaise * 10_000) / netSalesPaise) : null,
    feeSource: feeActual ? (estimated ? 'mixed' : 'actual') : estimated ? 'estimated' : null,
    estimated: courierEstimated || packingEstimated || feeFromRate || conversionEstimated,
    flags: {
      costEstimated,
      costMissing,
      courierMissing: false,
      courierEstimated,
      courierDefaultAbroad,
      packingEstimated,
      packingMissing,
      feeFromRate,
      feeMissing,
      gstEstimated: input.gstEstimated ?? false,
      conversionEstimated,
    },
  }
}

/**
 * What a payment really landed with the store, for the order page: the gateway's converted
 * base amount less its fee and the GST on it. `estimated` while either is our guess (our book
 * figure, or the store's fee card rate for the payment, international for another currency).
 */
export type PaymentReceived = {
  /** The gateway's converted rupee amount, or our book figure while it is not known. */
  basePaise: number
  feeBeforeGstPaise: number
  feeGstPaise: number
  /** basePaise − fee − GST on it. */
  receivedPaise: number
  /** The base amount is our book figure, not the gateway's. */
  baseEstimated: boolean
  /** The fee is from the store's rate, not the gateway; null when no rate prices it. */
  feeSource: 'actual' | 'rate' | 'missing'
  estimated: boolean
}

export function paymentReceived(p: ProfitPayment, costs: ProfitCostSettings): PaymentReceived {
  const base = settledBaseOf(p)
  // GST is shown as charged (it leaves the payout even when claimed back later).
  const fee = paymentFee(p, costs, false)
  let feeGst: number
  if (fee.source === 'actual') {
    const total = Math.max(0, p.feePaise ?? 0)
    feeGst =
      p.feeTaxPaise != null
        ? Math.min(total, Math.max(0, p.feeTaxPaise))
        : Math.round((total * FEE_GST_BPS) / (10_000 + FEE_GST_BPS))
  } else {
    const rateBefore = paymentFee(p, costs, true).paise
    feeGst = fee.paise - rateBefore
  }
  const feeSource = fee.source === 'none' ? 'actual' : fee.source
  return {
    basePaise: base.paise,
    feeBeforeGstPaise: fee.paise - feeGst,
    feeGstPaise: feeGst,
    receivedPaise: base.paise - fee.paise,
    baseEstimated: base.estimated,
    feeSource,
    estimated: base.estimated || feeSource !== 'actual',
  }
}

/**
 * Split an order's profit over its lines (for profit by product): net sales by each line's
 * share of the goods value, its own goods cost, and the order's packing, courier, messages, insurance, fees and RTO
 * by the same share. Whole paise, largest remainder, so the lines add back to the order exactly.
 */
export function allocateProfit(
  profit: Pick<OrderProfit, 'netSalesPaise' | 'courierPaise' | 'feesPaise' | 'rtoPaise'> & {
    packingPaise?: number
    messagesPaise?: number
    insurancePaise?: number
    conversionPaise?: number
    supplierCreditPaise?: number
  },
  lines: readonly { grossPaise: number; goodsPaise: number }[],
): {
  netSalesPaise: number
  goodsPaise: number
  /** Its share of the company's credit for a faulty item; already in `profitPaise`. */
  supplierCreditPaise: number
  profitPaise: number
}[] {
  const weights = lines.map((l) => Math.max(0, l.grossPaise))
  const share = (amount: number) => largestRemainder(amount, weights)
  const net = share(profit.netSalesPaise)
  const credit = share(profit.supplierCreditPaise ?? 0)
  const overhead = share(
    (profit.packingPaise ?? 0) +
      profit.courierPaise +
      (profit.messagesPaise ?? 0) +
      (profit.insurancePaise ?? 0) +
      profit.feesPaise +
      (profit.conversionPaise ?? 0) +
      profit.rtoPaise,
  )
  return lines.map((l, i) => {
    const netSalesPaise = net[i] ?? 0
    return {
      netSalesPaise,
      goodsPaise: l.goodsPaise,
      supplierCreditPaise: credit[i] ?? 0,
      profitPaise: netSalesPaise + (credit[i] ?? 0) - l.goodsPaise - (overhead[i] ?? 0),
    }
  })
}

/** Split a signed amount by weights, whole paise, adding back exactly. */
function largestRemainder(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, w) => a + w, 0)
  if (weights.length === 0) return []
  if (sum === 0) return weights.map((_, i) => (i === 0 ? total : 0))
  const sign = total < 0 ? -1 : 1
  const abs = Math.abs(total)
  const exact = weights.map((w) => (w * abs) / sum)
  const parts = exact.map(Math.floor)
  let left = abs - parts.reduce((a, b) => a + b, 0)
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    parts[i] = (parts[i] ?? 0) + 1
    left--
  }
  return parts.map((p) => p * sign)
}
