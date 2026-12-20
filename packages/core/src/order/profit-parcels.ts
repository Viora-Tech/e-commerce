/** SOURCE OF TRUTH: orderParcelCosts, deliveryRatesFor, packingSnapshot
 * WHAT:  Loads each order's parcels, consignments, boxes and destination, plus the store's
 *        recent courier charges, and prices packing and delivery per parcel
 *        (order/profit-estimates.ts PARCEL_COSTS); and the packing snapshot a consignment
 *        packed by hand keeps.
 * WHY:   profitFacts (order/profit-service.ts) reads hundreds of orders at once for the Profit
 *        reports; this keeps that to a fixed handful of queries.
 * WHERE: order/profit-service.ts profitFacts; order/fulfil.ts.
 */
import {
  address,
  fulfillmentOrder,
  fulfillmentOrderLine,
  type OrderLateQuote,
  type OrderShippingSnapshot,
  order,
  type StoreTx,
  shipment,
  store,
  variant,
} from '@commerce/db'
import { and, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { parcelBoxPreset } from '../shipping/parcel'
import { parseShippingSettings } from '../shipping/settings'
import { parseProfitCosts } from './profit'
import {
  buildDeliveryRates,
  DELIVERY_LOOKBACK_DAYS,
  type DeliveryRates,
  type ParcelCost,
  type ParcelShipment,
  parcelCost,
} from './profit-estimates'

const DAY_MS = 86_400_000

/**
 * The highest real courier charge per courier and state (abroad: per country) over the last 60
 * days (RLS: this store).
 */
async function deliveryRatesFor(tx: StoreTx, now = new Date()): Promise<DeliveryRates> {
  const since = new Date(now.getTime() - DELIVERY_LOOKBACK_DAYS * DAY_MS)
  const rows = await tx
    .select({
      provider: shipment.provider,
      stateCode: address.stateCode,
      country: address.country,
      chargePaise: sql<number>`max(${shipment.courierChargePaise})::int`,
    })
    .from(shipment)
    .innerJoin(order, eq(order.id, shipment.orderId))
    .innerJoin(address, eq(address.id, order.shippingAddressId))
    .where(
      and(
        isNotNull(shipment.courierChargePaise),
        ne(shipment.status, 'cancelled'),
        gte(shipment.createdAt, since),
      ),
    )
    .groupBy(shipment.provider, address.stateCode, address.country)
  return buildDeliveryRates(rows)
}

type OrderRow = {
  id: string
  status: string
  shippingAddressId: string | null
  /** Its shipping snapshot: the Delivery options route keeps checkout's courier quote. */
  shipping?: OrderShippingSnapshot | null
  /**
   * The order went out (profitFacts' shipped): a cancelled order that shipped keeps its packing
   * and delivery, estimated where nothing was booked here (a Shopify import fulfilled there).
   */
  shippedOut?: boolean
}

const positive = (paise: number | null | undefined) => (paise != null && paise > 0 ? paise : null)

/** A late quote's share for one parcel: the whole for an order's only parcel, else its own. */
function lateQuoteOf(late: OrderLateQuote, parcelId: string | null, parcelCount: number) {
  if (parcelCount <= 1) return positive(late.courierCostPaise)
  const own = late.parcels?.filter((p) => parcelId !== null && p.fulfillmentOrderId === parcelId)
  return positive(own?.reduce((sum, p) => sum + (p.courierCostPaise ?? 0), 0))
}

/**
 * Checkout's courier quote per parcel while nothing is booked (PARCEL_COSTS step 0): a cart split
 * across locations by each parcel route's fulfilment order, else the order's one route for its
 * only parcel (`only`, or the whole order when it has no parcels). Null when there is none.
 */
function quoteFor(o: OrderRow, parcelId: string | null, parcelCount: number): number | null {
  const delivery = o.shipping?.delivery
  if (!delivery) return null
  // Placed on backup: the courier that answered after checkout stopped waiting, when one did.
  if (!delivery.route && delivery.lateQuote)
    return lateQuoteOf(delivery.lateQuote, parcelId, parcelCount)
  if (delivery.parcels?.length) {
    if (!parcelId) return null
    const route = delivery.parcels.find((r) => r.fulfillmentOrderId === parcelId)
    return positive(route?.courierCostPaise)
  }
  return parcelCount <= 1 ? positive(delivery.courierCostPaise) : null
}

/**
 * Abroad, the courier service the shopper picked and paid for ("Calculated by courier",
 * ShipGlobal): what it quoted before the handling fee, and its app (order #2575). One pick
 * covers the whole order, so only an order with one parcel (or none) takes it. Null for a
 * Delivery options order, which keeps its own route quote.
 */
function courierPickFor(
  o: OrderRow,
  parcelCount: number,
): { quotePaise: number | null; quoteProvider: string } | null {
  const pick = o.shipping?.courier
  if (!pick || o.shipping?.delivery || parcelCount > 1) return null
  return { quotePaise: positive(pick.courierCostPaise), quoteProvider: pick.appId }
}

/** Checkout's quote for a parcel: the Delivery options route's, else the courier pick abroad. */
function parcelQuote(o: OrderRow, parcelId: string | null, parcelCount: number) {
  return courierPickFor(o, parcelCount) ?? { quotePaise: quoteFor(o, parcelId, parcelCount) }
}
type LineRow = {
  id: string
  orderId: string
  quantity: number
  giftCard: boolean
  boxPresetId: string | null
}

/** Each order's parcel costs, keyed by order id (orders with none map to an empty list). */
export async function orderParcelCosts(
  tx: StoreTx,
  orders: readonly OrderRow[],
  lines: readonly LineRow[],
): Promise<Map<string, ParcelCost[]>> {
  const out = new Map<string, ParcelCost[]>()
  if (orders.length === 0) return out
  const ids = orders.map((o) => o.id)
  const addressIds = orders.flatMap((o) => (o.shippingAddressId ? [o.shippingAddressId] : []))
  const states = addressIds.length
    ? await tx
        .select({ id: address.id, stateCode: address.stateCode, country: address.country })
        .from(address)
        .where(inArray(address.id, addressIds))
    : []
  const parcels = await tx
    .select({
      id: fulfillmentOrder.id,
      orderId: fulfillmentOrder.orderId,
      status: fulfillmentOrder.status,
    })
    .from(fulfillmentOrder)
    .where(inArray(fulfillmentOrder.orderId, ids))
  const parcelLines = parcels.length
    ? await tx
        .select({
          fulfillmentOrderId: fulfillmentOrderLine.fulfillmentOrderId,
          orderLineId: fulfillmentOrderLine.orderLineId,
          quantity: fulfillmentOrderLine.quantity,
        })
        .from(fulfillmentOrderLine)
        .where(
          inArray(
            fulfillmentOrderLine.fulfillmentOrderId,
            parcels.map((p) => p.id),
          ),
        )
    : []
  const consignments = await tx
    .select({
      orderId: shipment.orderId,
      fulfillmentOrderId: shipment.fulfillmentOrderId,
      provider: shipment.provider,
      status: shipment.status,
      courierChargePaise: shipment.courierChargePaise,
      packingCostPaise: shipment.packingCostPaise,
      insurancePaise: shipment.insurancePaise,
      createdAt: shipment.createdAt,
    })
    .from(shipment)
    .where(inArray(shipment.orderId, ids))
  // The store's own row (row-level security shows only it).
  const [s] = await tx.select({ apps: store.apps, shipping: store.shipping }).from(store).limit(1)
  const settings = parseShippingSettings(s?.shipping)
  const costs = parseProfitCosts(s?.apps)
  const rates = await deliveryRatesFor(tx)
  const addressOf = new Map(states.map((a) => [a.id, a]))
  const lineById = new Map(lines.map((l) => [l.id, l]))
  const boxCost = (picked: { quantity: number; boxPresetId: string | null }[]) =>
    parcelBoxPreset(picked, settings.boxPresets)?.costPaise ?? null
  const asShipment = (c: (typeof consignments)[number]): ParcelShipment => ({
    provider: c.provider,
    cancelled: c.status === 'cancelled',
    courierChargePaise: c.courierChargePaise,
    packingCostPaise: c.packingCostPaise,
    insurancePaise: c.insurancePaise,
  })
  const byAge = (a: { createdAt: Date }, b: { createdAt: Date }) =>
    a.createdAt.getTime() - b.createdAt.getTime()

  for (const o of orders) {
    const ctx = {
      orderCancelled: o.status === 'cancelled' && !o.shippedOut,
      shipsToAddress: o.shippingAddressId !== null,
      stateCode: o.shippingAddressId
        ? (addressOf.get(o.shippingAddressId)?.stateCode ?? null)
        : null,
      countryCode: o.shippingAddressId
        ? (addressOf.get(o.shippingAddressId)?.country ?? null)
        : null,
      defaultCourier: settings.enabled[0] ?? null,
      rates,
      defaultDeliveryPaise: costs.defaultDeliveryPaise,
    }
    const own = lines.filter((l) => l.orderId === o.id)
    const shipped = consignments.filter((c) => c.orderId === o.id).sort(byAge)
    const mine = parcels.filter((p) => p.orderId === o.id)
    // A parcel emptied by "Ship together" or an edit carries nothing: it is not counted.
    const filled = mine.filter((p) => parcelLines.some((pl) => pl.fulfillmentOrderId === p.id))
    const result: ParcelCost[] = []
    const push = (cost: ParcelCost | null) => {
      if (cost) result.push(cost)
    }
    if (mine.length === 0) {
      // An order older than parcels ships as one.
      const picked = own.filter((l) => !l.giftCard)
      push(
        parcelCost(
          {
            shippable: picked.length > 0,
            cancelled: false,
            boxCostPaise: boxCost(picked),
            shipments: shipped.map(asShipment),
            ...parcelQuote(o, null, 0),
          },
          ctx,
        ),
      )
    } else {
      const loose = shipped.filter((x) => x.fulfillmentOrderId === null)
      for (const p of mine) {
        const booked = shipped.filter((c) => c.fulfillmentOrderId === p.id)
        // A consignment that names no parcel (packed by hand, or booked before parcels) covers
        // the parcels with none of their own.
        if (loose.length > 0 && booked.length === 0) continue
        const picked = parcelLines
          .filter((pl) => pl.fulfillmentOrderId === p.id)
          .flatMap((pl) => {
            const line = lineById.get(pl.orderLineId)
            return line && !line.giftCard
              ? [{ quantity: pl.quantity, boxPresetId: line.boxPresetId }]
              : []
          })
        push(
          parcelCost(
            {
              shippable: picked.length > 0,
              cancelled: p.status === 'cancelled',
              boxCostPaise: boxCost(picked),
              shipments: booked.map(asShipment),
              ...parcelQuote(o, p.id, filled.length),
            },
            ctx,
          ),
        )
      }
      // Consignments booked for no single parcel (packed by hand across parcels) price alone.
      const orderBox = boxCost(own.filter((l) => !l.giftCard))
      // One such consignment for a one-parcel order abroad carries the courier pick's quote.
      const pick = loose.length === 1 ? courierPickFor(o, filled.length) : null
      for (const c of loose) {
        push(
          parcelCost(
            {
              shippable: true,
              cancelled: false,
              boxCostPaise: orderBox,
              shipments: [asShipment(c)],
              ...pick,
            },
            ctx,
          ),
        )
      }
    }
    out.set(o.id, result)
  }
  return out
}

/**
 * The packing snapshot for a consignment packed by hand: the box its products pick (else the
 * store's main box) and that box's cost now (PARCEL_COSTS).
 */
export async function packingSnapshot(
  tx: StoreTx,
  picks: readonly { variantId: string; quantity: number }[],
): Promise<{ packingCostPaise: number | null; boxPresetId: string | null }> {
  const variantIds = [...new Set(picks.map((p) => p.variantId))]
  const boxes = variantIds.length
    ? await tx
        .select({ id: variant.id, boxPresetId: variant.boxPresetId })
        .from(variant)
        .where(inArray(variant.id, variantIds))
    : []
  const [s] = await tx.select({ shipping: store.shipping }).from(store).limit(1)
  const boxOf = new Map(boxes.map((b) => [b.id, b.boxPresetId]))
  const box = parcelBoxPreset(
    picks.map((p) => ({ quantity: p.quantity, boxPresetId: boxOf.get(p.variantId) ?? null })),
    parseShippingSettings(s?.shipping).boxPresets,
  )
  return { packingCostPaise: box?.costPaise ?? null, boxPresetId: box?.id ?? null }
}
