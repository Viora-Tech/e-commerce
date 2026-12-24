import {
  activeShippingProviders,
  bookingContext,
  bookingPlan,
  compareCourierRates,
  datedCourierRows,
  defaultBoxPreset,
  effectiveWeightGrams,
  fillAvailability,
  heldParcels,
  lostServiceList,
  orderParcelsView,
  parcelBoxPreset,
  parcelInsuranceFacts,
  quoteDeclaredValuePaise,
  quoteInTurns,
  rebookableParcels,
  resolveParcelPackage,
  resolveParcelWeightGrams,
  rowCover,
  rowInsurance,
  type ShippingRegistry,
  shipFromFor,
  toShippingPolicy,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { address, customer, location, order, orderLine, store, variant } from '@commerce/db'
import { ASSUMED_WEIGHT_GRAMS } from '@commerce/shipping'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { markFailedRecently, recentRefusals } from './courier-refusal.service'
import type {
  DimensionsCm,
  DraftOrder,
  DraftParcel,
  PickupPlace,
  QuoteRequest,
  QuoteResult,
  ShipmentDraft,
} from './create-shipment.types'
import { withThumbnails } from './order-detail.service'
import { deliveryChoiceOf } from './shipment-choices'
import { loadShippingSettings } from './shipping.service'

export type {
  DimensionsCm,
  DraftOrder,
  DraftParcel,
  PickupPlace,
  QuoteRequest,
  QuoteResult,
  ShipmentDraft,
} from './create-shipment.types'

/**
 * The Create shipment flow (order page, Orders → Shipments, book by order number, bulk): what
 * step 1 pre-fills (`prepareShipments`) and what step 2 compares (`quoteShipments`). Booking
 * itself stays on `orders.createShipment` (one parcel) and `shipments.bulkBook` (several
 * orders), which take the courier the merchant picked here.
 */

const CLOSED_STATUSES = new Set(['cancelled', 'draft'])
const OPEN_PARCEL = new Set(['open', 'on_hold'])
/** Orders whose couriers are asked at the same time in one quote (bulk Create shipment): each
 *  order is several calls per courier (Delhivery: Surface, Express, transit days each). */
const QUOTE_ORDERS_AT_ONCE = 4

function lineTitle(title: string | null, variantTitle: string | null): string {
  const v = variantTitle?.trim()
  return [title?.trim() || '—', v && v !== 'Default' && v !== 'Default Title' ? v : null]
    .filter(Boolean)
    .join(' / ')
}

const toDims = (
  p: { lengthCm: number; widthCm: number; heightCm: number } | null,
): DimensionsCm | null => (p ? { length: p.lengthCm, width: p.widthCm, height: p.heightCm } : null)

/** Step 1's pre-fill for each order: its parcels (what is in each, from where), weight and
 *  box from the products, payment mode; plus the store's couriers, boxes and pickup places. */
export async function prepareShipments(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  orderIds: string[],
): Promise<ShipmentDraft> {
  const settings = await loadShippingSettings(tx, storeId)
  const { providers } = activeShippingProviders(registry, settings, secret)
  const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
  const storeName = s?.name ?? ''
  const box = defaultBoxPreset(settings)

  const places = await tx
    .select({
      id: location.id,
      name: location.name,
      city: location.city,
      pincode: location.pincode,
      line1: location.line1,
      line2: location.line2,
      stateCode: location.stateCode,
      phone: location.phone,
    })
    .from(location)
    .where(isNotNull(location.courierPickup))
    .orderBy(location.name)
  // The same address a booking from Settings › Shipping sends (Store details when it has no street).
  const storeFrom = (
    await shipFromFor(tx, { taxOrigin: null, storeAddress: true, settings, storeName })
  ).address
  const pickupPlaces: PickupPlace[] = [
    {
      id: null,
      name: storeFrom.name,
      city: storeFrom.city || null,
      pincode: storeFrom.pincode,
      line1: storeFrom.line1 || null,
      line2: storeFrom.line2 || null,
      stateCode: storeFrom.state || null,
      phone: storeFrom.phone || null,
    },
    ...places.flatMap((p) => (p.pincode ? [{ ...p, pincode: p.pincode }] : [])),
  ]

  const orders =
    orderIds.length === 0
      ? []
      : await tx
          .select({
            id: order.id,
            number: order.number,
            status: order.status,
            paymentMethod: order.paymentMethod,
            payOnlineRequestedAt: order.payOnlineRequestedAt,
            totalPaise: order.totalPaise,
            taxOrigin: order.taxOrigin,
            hasAddress: isNotNull(order.shippingAddressId),
            customerName: sql<string | null>`coalesce(${address.name}, ${customer.name})`,
            city: address.city,
            pincode: address.pincode,
            line1: address.line1,
            line2: address.line2,
            stateCode: address.stateCode,
            phone: address.phone,
            paymentStatus: order.paymentStatus,
            fulfillmentStatus: order.fulfillmentStatus,
            shipping: order.shipping,
          })
          .from(order)
          .leftJoin(address, eq(address.id, order.shippingAddressId))
          .leftJoin(customer, eq(customer.id, order.customerId))
          .where(inArray(order.id, orderIds))
  const orderLines =
    orders.length === 0
      ? []
      : await tx
          .select({
            id: orderLine.id,
            orderId: orderLine.orderId,
            variantId: orderLine.variantId,
            title: orderLine.title,
            variantTitle: orderLine.variantTitle,
            quantity: orderLine.quantity,
            fulfilledQuantity: orderLine.fulfilledQuantity,
            unitPricePaise: orderLine.unitPricePaise,
            giftCard: orderLine.giftCard,
            variantWeightGrams: variant.weightGrams,
            boxPresetId: variant.boxPresetId,
            packageLengthCm: variant.packageLengthCm,
            packageWidthCm: variant.packageWidthCm,
            packageHeightCm: variant.packageHeightCm,
          })
          .from(orderLine)
          .leftJoin(variant, eq(variant.id, orderLine.variantId))
          .where(
            and(
              inArray(
                orderLine.orderId,
                orders.map((o) => o.id),
              ),
              // Lines that need no shipping never go in a parcel; one holding only those is skipped.
              eq(orderLine.requiresShipping, true),
            ),
          )
  const lines = await withThumbnails(tx, orderLines)

  type Line = (typeof lines)[number]
  /* Every parcel line, with where it leaves from: availability is read in one go at the end. */
  const asked: Array<{ row: DraftParcel['lines'][number]; locationId: string | null }> = []
  const draftParcel = (
    base: Pick<DraftParcel, 'id' | 'position' | 'status' | 'locationName' | 'pickupLocationId'>,
    picked: Array<{ line: Line; quantity: number }>,
    valuePaise: number | null,
    locationId: string | null,
  ): DraftParcel => {
    const weighed = picked.map((p) => ({ ...p.line, quantity: p.quantity }))
    const dims = resolveParcelPackage(weighed, settings.boxPresets)
    return {
      ...base,
      lines: picked.map((p) => {
        const row: DraftParcel['lines'][number] = {
          id: p.line.id,
          title: lineTitle(p.line.title, p.line.variantTitle),
          quantity: p.quantity,
          imageUrl: p.line.imageUrl,
          sku: p.line.sku,
          unitPricePaise: p.line.unitPricePaise,
          weightGrams: p.line.variantWeightGrams,
          availability: { inStock: p.quantity, preorder: null, restockOn: null },
        }
        asked.push({ row, locationId })
        return row
      }),
      valuePaise:
        valuePaise ?? picked.reduce((sum, p) => sum + p.line.unitPricePaise * p.quantity, 0),
      weightGrams: effectiveWeightGrams(
        // Products plus the packing of the box this parcel goes in.
        resolveParcelWeightGrams(
          weighed,
          parcelBoxPreset(weighed, settings.boxPresets)?.weightGrams ?? 0,
        ),
        dims,
      ),
      dimensionsCm: toDims(dims),
      boxName: parcelBoxPreset(weighed, settings.boxPresets)?.name ?? null,
    }
  }

  const drafts: DraftOrder[] = []
  for (const o of orders) {
    const own = lines.filter((l) => l.orderId === o.id)
    const byLine = new Map(own.map((l) => [l.id, l]))
    const parcels: DraftParcel[] = []
    const all = await orderParcelsView(tx, o.id)
    // A held parcel (Hold fulfilment) waits for its release; booking it is refused anyway.
    const held = new Set((await heldParcels(tx, o.id)).map((p) => p.id))
    /* A parcel whose label was cancelled is packed but not on its way: it books again with
       the units in its box (`rebookableParcels`). */
    const rebook = await rebookableParcels(tx, o.id)
    const views = all.filter(
      (p) =>
        (OPEN_PARCEL.has(p.status) || (p.status !== 'cancelled' && rebook.has(p.id))) &&
        !held.has(p.id),
    )
    // A parcel that is the whole order is worth the order; one of several, its own share.
    const live = all.filter((p) => p.status !== 'cancelled')
    for (const view of views) {
      const unpacked = view.lines.flatMap((l) => {
        const line = byLine.get(l.orderLineId)
        const quantity = l.quantity - l.fulfilledQuantity
        return line && quantity > 0 ? [{ line, quantity }] : []
      })
      const picked =
        unpacked.length > 0 || !rebook.has(view.id)
          ? unpacked
          : view.lines.flatMap((l) => {
              const line = byLine.get(l.orderLineId)
              return line && l.fulfilledQuantity > 0
                ? [{ line, quantity: l.fulfilledQuantity }]
                : []
            })
      if (picked.length === 0) continue
      const from = await shipFromFor(tx, {
        taxOrigin: o.taxOrigin,
        locationId: view.locationId,
        settings,
        storeName,
      })
      parcels.push(
        draftParcel(
          {
            id: view.id,
            position: view.position,
            status: view.status === 'on_hold' ? 'on_hold' : 'open',
            locationName: view.locationName,
            pickupLocationId: from.locationId,
          },
          picked,
          /* Part of the parcel already shipped (by hand, or before an import): what is left is
             worth its own lines, not the order (#2073: a ₹3,799 wrist rest insured on ₹28,649,
             owner 22 Nov 2026). */
          unpacked.length > 0 && view.lines.some((l) => l.fulfilledQuantity > 0)
            ? null
            : live.length === 1
              ? o.totalPaise
              : view.totalPaise,
          view.locationId,
        ),
      )
    }
    // An order older than parcels ships whole: every unit still unpacked.
    if (all.length === 0) {
      const unpacked = own.flatMap((line) => {
        const quantity = line.quantity - line.fulfilledQuantity
        return quantity > 0 && !line.giftCard ? [{ line, quantity }] : []
      })
      const picked =
        unpacked.length > 0 || !rebook.has(null)
          ? unpacked
          : own.flatMap((line) =>
              line.fulfilledQuantity > 0 && !line.giftCard
                ? [{ line, quantity: line.fulfilledQuantity }]
                : [],
            )
      if (picked.length > 0) {
        const from = await shipFromFor(tx, { taxOrigin: o.taxOrigin, settings, storeName })
        parcels.push(
          draftParcel(
            { id: null, position: 1, locationName: null, pickupLocationId: from.locationId },
            picked,
            /* Some units already left (shipped before a Shopify import, or by hand): what is
               left is worth its own lines, not the order (#2117: a ₹8,499 mouse insured on
               ₹19,700, owner 4 Dec 2026). */
            unpacked.length > 0 && own.some((l) => l.fulfilledQuantity > 0) ? null : o.totalPaise,
            null,
          ),
        )
      }
    }
    drafts.push({
      orderId: o.id,
      orderNumber: o.number,
      customerName: o.customerName,
      city: o.city,
      pincode: o.pincode,
      line1: o.line1,
      line2: o.line2,
      stateCode: o.stateCode,
      phone: o.phone,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      paymentMode: o.paymentMethod === 'cod' ? 'cod' : 'prepaid',
      payOnlineRequestedAt: o.paymentMethod === 'cod' ? o.payOnlineRequestedAt : null,
      totalPaise: o.totalPaise,
      blocked: CLOSED_STATUSES.has(o.status)
        ? 'closed'
        : !o.hasAddress
          ? 'no_address'
          : parcels.length === 0
            ? held.size > 0
              ? 'on_hold'
              : 'nothing_to_ship'
            : null,
      parcels,
      unitsOrdered: own.reduce((n, l) => n + (l.giftCard ? 0 : l.quantity), 0),
      deliveryChoice: deliveryChoiceOf(o.shipping),
    })
  }
  // In the order the caller asked for (the rows the merchant ticked).
  drafts.sort((a, b) => orderIds.indexOf(a.orderId) - orderIds.indexOf(b.orderId))

  await fillAvailability(tx, asked)

  return {
    couriers: providers.map((p) => ({
      id: p.id,
      label: p.label,
      hasRates: Boolean(p.quoteRate),
      hasPickup: Boolean(p.schedulePickup),
    })),
    boxes: settings.boxPresets,
    defaultBoxId: box?.id ?? null,
    pickupPlaces,
    orders: drafts,
    insureByDefault: settings.policy.insureByDefault,
  }
}

/**
 * Step 2: every connected courier's price, delivery date and COD support for each parcel, from
 * the pickup place picked in step 1 to the order's address. A courier that fails or says no
 * gets its own row with the reason, never blanking the others (`compareCourierRates`).
 */
export async function quoteShipments(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  requests: QuoteRequest[],
  now = new Date(),
): Promise<QuoteResult[]> {
  const settings = await loadShippingSettings(tx, storeId)
  const { providers } = activeShippingProviders(registry, settings, secret)
  if (requests.length === 0) return []
  const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
  const rows = await tx
    .select({
      id: order.id,
      totalPaise: order.totalPaise,
      paymentMethod: order.paymentMethod,
      taxOrigin: order.taxOrigin,
      pincode: address.pincode,
      country: address.country,
      city: address.city,
      shippingPaise: order.shippingPaise,
      shipping: order.shipping,
    })
    .from(order)
    .innerJoin(address, eq(address.id, order.shippingAddressId))
    .where(
      inArray(
        order.id,
        requests.map((r) => r.orderId),
      ),
    )
  const byId = new Map(rows.map((r) => [r.id, r]))
  const policy = toShippingPolicy(settings)
  // Services that gave no tracking number for these PIN codes today: marked and put last.
  const refused = await recentRefusals(
    tx,
    storeId,
    rows.map((r) => r.pincode),
    now,
  )

  const quoteOne = async (r: QuoteRequest): Promise<QuoteResult | null> => {
    const o = byId.get(r.orderId)
    if (!o) return null
    const from = await shipFromFor(tx, {
      taxOrigin: o.taxOrigin,
      locationId: r.pickupLocationId ?? undefined,
      storeAddress: r.pickupLocationId === null,
      settings,
      storeName: s?.name ?? '',
    })
    const dims = r.dimensionsCm
      ? {
          lengthCm: r.dimensionsCm.length,
          widthCm: r.dimensionsCm.width,
          heightCm: r.dimensionsCm.height,
        }
      : null
    const chargedWeightGrams = effectiveWeightGrams(r.weightGrams ?? ASSUMED_WEIGHT_GRAMS, dims)
    // Priced on exactly the value booking declares to the courier, the couriers' rates too.
    const value = await quoteDeclaredValuePaise(
      tx,
      o.id,
      r.fulfillmentOrderId,
      o.totalPaise,
      r.declaredValuePaise ?? o.totalPaise,
    )
    const options = await compareCourierRates(providers, {
      originPincode: from.address.pincode,
      destinationPincode: o.pincode,
      weightGrams: chargedWeightGrams,
      declaredValuePaise: value,
      paymentMode: r.paymentMode ?? (o.paymentMethod === 'cod' ? 'cod' : 'prepaid'),
      destinationCountry: o.country,
      destinationCity: o.city,
      ...(r.dimensionsCm ? { dimensionsCm: r.dimensionsCm } : {}),
    })
    /* What the drawer's Shipping insurance switch adds to each row: Delhivery Protect for this
         parcel's products, the route's own rate, or nothing known (couriers quote none). */
    const facts = await parcelInsuranceFacts(tx, storeId, o.id, r.fulfillmentOrderId)
    const dated = markFailedRecently(
      datedCourierRows(options, policy, now),
      refused,
      o.pincode,
    ).map((row) => ({
      ...row,
      insurance: row.problem ? null : rowInsurance(row, facts, value),
      cover: rowCover(row, facts, value),
    }))
    const app = await bookingContext(tx, storeId, o.id, r.fulfillmentOrderId)
    const saved = app?.delivery
    if (!app || !saved?.route) {
      // A "Calculated by courier" rate: the service the shopper paid for starts picked.
      const pick = o.shipping?.courier
      return {
        orderId: o.id,
        fulfillmentOrderId: r.fulfillmentOrderId ?? null,
        chargedWeightGrams,
        originPincode: from.address.pincode,
        options: pick
          ? dated.map((row) =>
              row.providerId === pick.appId && row.serviceId === pick.serviceId
                ? { ...row, chosenAtCheckout: true }
                : row,
            )
          : dated,
        checkout: null,
      }
    }
    const plan = bookingPlan(dated, app, { insured: saved.insured })
    return {
      orderId: o.id,
      fulfillmentOrderId: r.fulfillmentOrderId ?? null,
      chargedWeightGrams,
      originPincode: from.address.pincode,
      options: dated.map((row) =>
        row.optionKey === plan.chosenKey ? { ...row, chosenAtCheckout: true } : row,
      ),
      checkout: {
        optionName: saved.optionName,
        carrier: saved.route.carrier,
        serviceLabel: saved.route.serviceLabel,
        providerId: saved.route.providerId,
        insured: saved.insured,
        chargedPaise: o.shippingPaise,
        chosenKey: plan.chosenKey,
        problem: plan.chosenProblem,
        fallbackKey: plan.fallbackKey,
      },
    }
  }
  /* A few orders at a time, and once more alone for an order where a courier lost its service
     list (only "Delhivery" left, no Surface row to match the shopper's route): 10 Dec, #2571
     and #2572 asked in one burst could not book the route the order page books. */
  const results = await quoteInTurns(
    requests,
    QUOTE_ORDERS_AT_ONCE,
    quoteOne,
    (res) => res !== null && lostServiceList(res.options, providers),
  )
  return results.filter((r): r is QuoteResult => r !== null)
}
