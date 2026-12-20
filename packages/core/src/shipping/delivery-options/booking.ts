/** SOURCE OF TRUTH: booking a delivery option order — WHAT: reads the route saved on an order,
 * finds it among the Create shipment rate rows (marked "Chosen at checkout"), says why it
 * cannot be booked when it cannot, and names the fallback: the next route by the option's
 * strategy among those that still fit (product rule pool, insurance, COD, same or faster
 * speed) / WHY: what the merchant pays the courier must match what the shopper was charged
 * for, and a failed route must never be swapped for another one silently.
 */
import {
  fulfillmentOrder,
  type OrderDeliveryParcelRoute,
  type OrderDeliveryRoute,
  type OrderShippingSnapshot,
  order,
  orderLine,
  orderNote,
  type StoreTx,
  shipment,
  variant,
} from '@commerce/db'
import type { ShippingProvider } from '@commerce/shipping'
import { and, asc, eq } from 'drizzle-orm'
import type { StoreContext } from '../../context'
import { orderParcelsView, type ParcelView } from '../../order/parcel-view'
import type { CourierRateRow } from '../courier-rates'
import type { DeliveryOption, RouteSelector, RouteSetting } from './config'
import {
  type ProviderAnswer,
  type Route,
  routeKey,
  routesFromAnswers,
  selectorMatches,
} from './routes'
import { matchingRules, poolAllows, type RulePool, rulePool } from './rules'
import { activeDeliveryConfig, cartItemFacts } from './service'

/** The route an order saved at checkout, if it was placed with the Delivery options app. */
function orderDeliveryRoute(
  shipping: OrderShippingSnapshot | null | undefined,
): OrderDeliveryRoute | null {
  return shipping?.delivery ?? null
}

/** The order page's parcels (`orderParcelsView`) with each one's booking charge, for its margin. */
export async function orderParcelsWithCharges(
  tx: StoreTx,
  orderId: string,
  shipping: OrderShippingSnapshot | null | undefined,
): Promise<{
  parcels: ParcelView[]
  parcelCourierCharges: Record<string, number>
  parcelInsuranceCosts: Record<string, number>
}> {
  const parcels = await orderParcelsView(tx, orderId)
  const booked = await parcelBookings(tx, orderId, shipping)
  return { parcels, parcelCourierCharges: booked.charges, parcelInsuranceCosts: booked.insurance }
}

/**
 * Each parcel's own booking charge and insurance cost (fulfilment order id -> paise, the latest
 * label that was not cancelled), so a split cart's shipping margin adds up every parcel
 * (`shippingMargin`). Empty for an order without parcel routes.
 */
async function parcelBookings(
  tx: StoreTx,
  orderId: string,
  shipping: OrderShippingSnapshot | null | undefined,
): Promise<{ charges: Record<string, number>; insurance: Record<string, number> }> {
  if (!shipping?.delivery?.parcels?.length) return { charges: {}, insurance: {} }
  const rows = await tx
    .select({
      parcelId: shipment.fulfillmentOrderId,
      chargePaise: shipment.courierChargePaise,
      insurancePaise: shipment.insurancePaise,
      status: shipment.status,
    })
    .from(shipment)
    .where(eq(shipment.orderId, orderId))
    .orderBy(asc(shipment.createdAt))
  const charges: Record<string, number> = {}
  const insurance: Record<string, number> = {}
  for (const r of rows) {
    if (!r.parcelId || r.status === 'cancelled') continue
    if (r.chargePaise !== null) charges[r.parcelId] = r.chargePaise
    if (r.insurancePaise !== null) insurance[r.parcelId] = r.insurancePaise
  }
  return { charges, insurance }
}

/** A fulfilment order as booking matches it to a saved parcel route. */
export type ParcelRef = {
  id?: string | null | undefined
  locationId: string
  status: string
  /** The variants it carries: tells apart two parcels at one location (a rule split). */
  variantIds?: readonly string[] | undefined
}

/** Both name variants and none in common: not the same parcel. Otherwise no objection. */
const sameGoods = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  !a?.length || !b?.length || a.some((v) => b.includes(v))

/**
 * The saved entry a parcel of a split cart reads its courier from: the one stamped with its
 * fulfilment order id, else by location (a pre-order parcel the pre-order one first).
 */
export function parcelRouteOf(
  delivery: OrderDeliveryRoute | null | undefined,
  parcel: ParcelRef,
): OrderDeliveryParcelRoute | null {
  const routes = delivery?.parcels ?? []
  const byId = parcel.id ? routes.find((p) => p.fulfillmentOrderId === parcel.id) : undefined
  const here = routes.filter((p) => p.locationId === parcel.locationId)
  return byId ?? here.find((p) => p.onHold === (parcel.status === 'on_hold')) ?? here[0] ?? null
}

/**
 * The route to book for one parcel of the order: the courier checkout quoted for that parcel
 * (the route stamped with its fulfilment order id; else matched by its location, a pre-order
 * parcel to the pre-order one first), else the order's route. Booking the whole order, or an
 * order with one parcel, is the order's route unchanged. The id match keeps a released
 * pre-order parcel on its own route when its location also has an in-stock parcel.
 */
export function deliveryForParcel(
  delivery: OrderDeliveryRoute | null,
  parcel: ParcelRef | null | undefined,
): OrderDeliveryRoute | null {
  if (!delivery?.parcels?.length || !parcel) return delivery
  const own = parcelRouteOf(delivery, parcel)
  if (!own) return delivery
  const { locationId: _l, onHold: _h, fulfillmentOrderId: _f, ...route } = own
  return { ...delivery, ...route }
}

/** A late quote's parcels stamped the same way; parcels placed as one may share an id. */
function withLateIds(delivery: OrderDeliveryRoute, made: readonly ParcelRef[]): OrderDeliveryRoute {
  const { lateQuote } = delivery
  if (!lateQuote?.parcels?.some((p) => !p.fulfillmentOrderId)) return delivery
  const parcels = lateQuote.parcels.map((p) => ({
    ...p,
    fulfillmentOrderId:
      p.fulfillmentOrderId ??
      made.find(
        (m) =>
          m.locationId === p.locationId &&
          (m.status === 'on_hold') === p.onHold &&
          sameGoods(m.variantIds, p.variantIds),
      )?.id ??
      undefined,
  }))
  return { ...delivery, lateQuote: { ...lateQuote, parcels } }
}

/**
 * Stamp each saved parcel route with the fulfilment order placing made for it (same location,
 * pre-order with pre-order), each used once. Unchanged (same object) when there is nothing to
 * stamp, so callers can skip the write.
 */
export function withParcelIds(
  delivery: OrderDeliveryRoute | null | undefined,
  made: readonly ParcelRef[],
): OrderDeliveryRoute | null | undefined {
  if (delivery?.lateQuote) return withLateIds(delivery, made)
  if (!delivery?.parcels?.length) return delivery
  const taken = new Set<string>()
  let changed = false
  const parcels = delivery.parcels.map((p) => {
    if (p.fulfillmentOrderId) return p
    const fo = made.find(
      (m) =>
        m.id &&
        !taken.has(m.id) &&
        m.locationId === p.locationId &&
        (m.status === 'on_hold') === p.onHold &&
        sameGoods(m.variantIds, p.variantIds),
    )
    if (!fo?.id) return p
    taken.add(fo.id)
    changed = true
    return { ...p, fulfillmentOrderId: fo.id }
  })
  return changed ? { ...delivery, parcels } : delivery
}

/** Save the new parcels' ids on the order's parcel routes (`withParcelIds`); no-op without. */
export async function saveParcelIds(
  tx: StoreTx,
  orderId: string,
  made: readonly ParcelRef[],
): Promise<void> {
  const [o] = await tx.select({ shipping: order.shipping }).from(order).where(eq(order.id, orderId))
  const delivery = o?.shipping?.delivery
  const stamped = withParcelIds(delivery, made)
  if (!o?.shipping || !stamped || stamped === delivery) return
  await tx
    .update(order)
    .set({ shipping: { ...o.shipping, delivery: stamped } })
    .where(eq(order.id, orderId))
}

/** What a Create shipment rate row is as a route (carrier, channel, speed, insures). */
export function rowRoute(row: CourierRateRow, settings: readonly RouteSetting[]): Route | null {
  const answer: ProviderAnswer = {
    providerId: row.providerId,
    providerLabel: row.providerName,
    status: 'ok',
    source: 'live',
    ms: null,
    error: null,
    serviceable: row.problem !== 'not_serviceable',
    services: [
      {
        serviceId: row.serviceId ?? '',
        serviceLabel: row.serviceLabel ?? row.providerName,
        carrier: row.carrier ?? null,
        pricePaise: row.pricePaise,
        codPricePaise: null,
        insurancePaise: null,
        minTransitDays: row.minTransitDays,
        maxTransitDays: row.maxTransitDays,
        codAvailable: row.codAvailable,
      },
    ],
  }
  return routesFromAnswers([answer], settings, 500)[0] ?? null
}

export type BookingContext = {
  delivery: OrderDeliveryRoute | null
  option: DeliveryOption | null
  rules: RulePool['applied']
  settings: RouteSetting[]
}

/**
 * The app's facts for booking one order: its saved route and option, the product route rules
 * its items match, and the route settings. Null when the app is off for the store.
 */
export async function bookingContext(
  tx: StoreTx,
  storeId: string,
  orderId: string,
  fulfillmentOrderId?: string | null,
): Promise<BookingContext | null> {
  const config = await activeDeliveryConfig(tx, storeId)
  if (!config) return null
  const [o] = await tx.select({ shipping: order.shipping }).from(order).where(eq(order.id, orderId))
  // Booking one parcel of a split cart: the courier quoted for that parcel.
  const [parcel] = fulfillmentOrderId
    ? await tx
        .select({
          id: fulfillmentOrder.id,
          locationId: fulfillmentOrder.locationId,
          status: fulfillmentOrder.status,
        })
        .from(fulfillmentOrder)
        .where(
          and(eq(fulfillmentOrder.id, fulfillmentOrderId), eq(fulfillmentOrder.orderId, orderId)),
        )
    : []
  const delivery = deliveryForParcel(orderDeliveryRoute(o?.shipping), parcel)
  const lines = await tx
    .select({ variantId: variant.id })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId))
  // Per variant: a rule may hold only some of a product's variants.
  const items = await cartItemFacts(
    tx,
    lines.map((l) => l.variantId),
  )
  const option = delivery ? (config.options.find((x) => x.id === delivery.optionId) ?? null) : null
  // An order from before the app (or on zone rates) still follows rules meant for every option.
  const rules = option
    ? matchingRules(config.rules, option.id, items)
    : matchingRules(
        config.rules.filter((r) => r.optionIds === 'all'),
        '',
        items,
      )
  return { delivery, option, rules, settings: config.routeSettings }
}

export type BookingPlan = {
  /** The row of the route saved at checkout, when it can still be booked. */
  chosenKey: string | null
  /** Why the saved route cannot be booked: the courier's reason, or `not_offered`. */
  chosenProblem: string | null
  /** The next route by the option's strategy that still fits the order. */
  fallbackKey: string | null
  /** Rows the product route rules (and insurance) allow. */
  allowedKeys: string[]
}

type SavedRoute = NonNullable<OrderDeliveryRoute['route']>

/**
 * The rate row of the route saved at checkout: its exact service row (`delhivery:S`), else, when
 * the courier's service list failed and only its plain row came back (`serviceId` null, key
 * `delhivery`), that plain row of the same courier. Booking a plain row sends the saved service
 * (`plainRowService`), so it is still the shopper's route. Never a row of another courier.
 */
export function savedRouteRow<R extends Pick<CourierRateRow, 'providerId' | 'serviceId'>>(
  rows: readonly R[],
  saved: Pick<SavedRoute, 'key' | 'providerId'>,
): R | undefined {
  return (
    rows.find((row) => routeKey(row.providerId, row.serviceId ?? '') === saved.key) ??
    rows.find((row) => row.serviceId === null && row.providerId === saved.providerId)
  )
}

/** The service a booking names when it named none, and its name for the shipment. */
export type PlainService = {
  serviceId: string
  serviceLabel: string | null
  carrier: string | null
}

type PlainCourier = Pick<ShippingProvider, 'id' | 'label' | 'defaultServiceId' | 'services'>

/**
 * The service to book when the merchant picked a courier's plain row (its service list failed, so
 * the row has no `serviceId`), or booked with no service at all. In order: the route the shopper
 * saved at checkout, when it is on this courier; the default route of the product route rule
 * (Delivery options) when it names a service of this courier; the courier's own default
 * (`defaultServiceId`: Delhivery's Connect page mode, Surface unless Express is on). Null: the
 * courier chooses (RapidShyp books by its account priority).
 */
export function plainRowService(
  provider: PlainCourier,
  facts: { route: SavedRoute | null | undefined; ruleDefault: RouteSelector | null | undefined },
): PlainService | null {
  const { route, ruleDefault } = facts
  if (route && route.providerId === provider.id && route.serviceId) {
    return { serviceId: route.serviceId, serviceLabel: route.serviceLabel, carrier: route.carrier }
  }
  const ruled = ruleDefault ? ruleService(provider, ruleDefault) : null
  if (ruled) return ruled
  if (!provider.defaultServiceId) return null
  const own = provider.services?.find((s) => s.serviceId === provider.defaultServiceId)
  return {
    serviceId: provider.defaultServiceId,
    serviceLabel: own ? `${provider.label} ${own.serviceLabel}` : null,
    carrier: null,
  }
}

/** A rule's default route as a service of this courier: pinned to it, or one of its fixed
 *  services the selector means ("Delhivery, Express" → `E`). */
function ruleService(provider: PlainCourier, sel: RouteSelector): PlainService | null {
  if (sel.serviceId && sel.channel === provider.id) {
    return { serviceId: sel.serviceId, serviceLabel: null, carrier: null }
  }
  if (!provider.services?.length) return null
  const answer: ProviderAnswer = {
    providerId: provider.id,
    providerLabel: provider.label,
    status: 'ok',
    source: 'live',
    ms: null,
    error: null,
    serviceable: true,
    services: provider.services.map((s) => ({
      serviceId: s.serviceId,
      serviceLabel: s.serviceLabel,
      carrier: null,
      pricePaise: null,
      codPricePaise: null,
      insurancePaise: null,
      minTransitDays: null,
      maxTransitDays: null,
      codAvailable: null,
    })),
  }
  const match = routesFromAnswers([answer], [], 500).find((r) => selectorMatches(r, sel))
  return match
    ? {
        serviceId: match.serviceId,
        serviceLabel: `${provider.label} ${match.serviceLabel}`,
        carrier: null,
      }
    : null
}

/**
 * The rule default route for booking one order (its product route rules, `bookingContext`):
 * the top matching rule's, as `rulePool` reads it.
 */
export const ruleDefaultRoute = (rules: BookingContext['rules']): RouteSelector | null =>
  rulePool(rules, []).defaultRoute?.selector ?? null

/** Find the saved route among the rate rows, and the fallback when it cannot be booked. */
export function bookingPlan(
  rows: readonly CourierRateRow[],
  ctx: BookingContext,
  opts: { insured: boolean },
): BookingPlan {
  const candidates = rows.flatMap((row) => {
    const route = rowRoute(row, ctx.settings)
    return route ? [{ row, route }] : []
  })
  const pool = rulePool(
    ctx.rules,
    candidates.map((c) => c.route),
  )
  const speed = ctx.option?.speed ?? null
  /* A rule that forces its default route (`forceRoute`, #1782): that route carries the parcel
     whatever the option's speed, and it is what the fallback tries first. */
  const forced = pool.defaultRoute?.force ? pool.defaultRoute.selector : null
  const isForced = (route: Route) => forced !== null && selectorMatches(route, forced)
  const allowed = candidates.filter(
    ({ row, route }) =>
      row.problem === null &&
      // The merchant's own account inside an aggregator: theirs to pick, never a rule's fallback.
      !row.ownAccount &&
      poolAllows(pool, route) &&
      (!opts.insured || route.insures) &&
      (speed !== 'express' || route.speed === 'express' || isForced(route)),
  )
  const forcedKeys = new Set(
    allowed.filter(({ route }) => isForced(route)).map(({ row }) => row.optionKey),
  )
  const saved = ctx.delivery?.route ?? null
  const chosen = saved ? savedRouteRow(rows, saved) : undefined
  const chosenOk = chosen && chosen.problem === null ? chosen : null
  const strategy = ctx.option?.strategy ?? 'cheapest'
  const price = (r: CourierRateRow) => r.pricePaise ?? Number.MAX_SAFE_INTEGER
  const ranked = allowed
    .map((c) => c.row)
    .filter((r) => r !== chosen)
    .sort(
      (a, b) =>
        Number(!forcedKeys.has(a.optionKey)) - Number(!forcedKeys.has(b.optionKey)) ||
        (strategy === 'fastest'
          ? (a.deliveryBy ?? '9999').localeCompare(b.deliveryBy ?? '9999') || price(a) - price(b)
          : price(a) - price(b)),
    )
  // No route saved (an order on backup, or from before the rule): the forced route is the pick.
  const forcedPick = !saved ? ranked.find((r) => forcedKeys.has(r.optionKey)) : undefined
  return {
    chosenKey: chosenOk?.optionKey ?? forcedPick?.optionKey ?? null,
    chosenProblem:
      !saved || chosenOk ? null : chosen ? (chosen.problemDetail ?? chosen.problem) : 'not_offered',
    fallbackKey: saved && !chosenOk ? (ranked[0]?.optionKey ?? null) : null,
    allowedKeys: allowed.map((c) => c.row.optionKey),
  }
}

/**
 * The merchant booked another route on purpose (another row in Create shipment, or a courier
 * picked for the order in bulk): the order's timeline says which, against the route the shopper
 * paid for, so shipping cost and promise questions have an answer later.
 */
export async function noteOffRoute(
  ctx: StoreContext,
  orderId: string,
  route: NonNullable<OrderDeliveryRoute['route']>,
  bookedWith: string,
  bookedService: string | undefined,
): Promise<void> {
  const booked = [bookedService?.trim(), `via ${bookedWith}`].filter(Boolean).join(' ')
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId,
    body: `Booked ${booked} instead of the route chosen at checkout: ${route.carrier} ${route.serviceLabel} via ${route.providerId}.`,
    author: null,
  })
}
