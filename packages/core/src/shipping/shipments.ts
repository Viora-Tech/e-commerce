import {
  address,
  fulfillmentOrder,
  fulfillmentOrderLine,
  newId,
  type OrderDeliveryRoute,
  order,
  orderLine,
  product,
  shipment,
  store,
  variant,
} from '@commerce/db'
import { isDomesticCountry, type ShippingProvider } from '@commerce/shipping'
import { and, eq, gte, inArray, ne, or, sql } from 'drizzle-orm'
import { effectiveHsCode } from '../catalog/effective-tax'
import type { StoreContext } from '../context'
import { fulfilParcelLines, fulfilRemainingLines } from '../order/fulfil'
import { assertNotHeld } from '../order/fulfillment-hold'
import { ensureFulfillmentOrders, soleFulfillmentOrder } from '../order/fulfillment-orders'
import { separateShippedUnits } from '../order/parcel-split'
import { recomputeOrderStatuses } from '../order/recompute'
import { assertWaybillFree } from '../order/waybill-owner'
import { insertOutboxEvent } from '../outbox/write'
import { assertPackSerials, type PackSerials, recordPackedSerials } from '../serials/pack'
import { noteAwbChanged } from './awb-change'
import {
  bookedCourier,
  noteBooking,
  noteCourierSwapped,
  recordPickupAtBooking,
} from './booking-truth'
import { withCourierPick } from './courier-calculated'
import { customsFields, customsValues } from './customs-value'
import {
  bookingContext,
  deliveryForParcel,
  noteOffRoute,
  plainRowService,
  ruleDefaultRoute,
} from './delivery-options/booking'
import { bookingInsurancePaise, declaredValuePaise } from './delivery-options/insurance'
import { bookedCarrier } from './delivery-options/routes'
import { issuedInvoice } from './invoice-number'
import { shipmentDocumentsAsLabel } from './label-documents'
import { storeShippingLabel } from './label-store'
import {
  courierOrderFor,
  courierOrderRefsUsed,
  courierShipmentNumber,
  markCourierOrderBooked,
} from './order-push'
import {
  effectiveWeightGrams,
  parcelBoxPreset,
  resolveParcelPackage,
  resolveParcelWeightGrams,
} from './parcel'
import { bookWithMemory } from './saved-order'
import { parseShippingSettings } from './settings'
import { shipFromFor } from './ship-from'
import { rebookableParcels } from './shipment-cancel'
import { storedLabelUrl } from './shipment-state'

export type ShipmentRow = typeof shipment.$inferSelect

export { applyTracking } from './apply-tracking'

/** Statuses the tracking job keeps polling; the rest are terminal. */
export const OPEN_SHIPMENT_STATUSES = [
  'created',
  'picked_up',
  'in_transit',
  'out_for_delivery',
] as const

/**
 * Book a consignment with the courier for an order and record it.
 *
 * The order must have a shipping address. Parcel weight is the order's own
 * variant weights (500 g when a line has none) plus the packing weight of the
 * box it goes in (see `resolveParcelWeightGrams`). A
 * product/variant's own box (custom dims, or a named preset), when every line
 * agrees on one, can push that weight up to its volumetric weight, since
 * couriers bill by whichever is greater. The order is marked fulfilled here
 * because the label exists now; whether the courier has collected it is what
 * tracking is for.
 */
export type CreateShipmentOptions = {
  /** Overrides the computed weight, e.g. the merchant's per-row edit in the booking panel. */
  weightGrams?: number | undefined
  dimensionsCm?: { length: number; width: number; height: number } | undefined
  /** Explicit merchant choice; defaults from the store's "insure above ₹X" policy when omitted. */
  insured?: boolean | undefined
  /**
   * Book just this parcel (fulfilment order) of the order: its unpacked units, leaving from its
   * location. Omitted, the whole order goes in one consignment, as before.
   */
  fulfillmentOrderId?: string | undefined
  /**
   * Where the courier collects it, picked in the Create shipment flow: a location id, or null
   * for Settings › Shipping's address. Omitted, the parcel's location decides (`shipFromFor`).
   */
  pickupLocationId?: string | null | undefined
  /** Cash on delivery or prepaid; defaults from the order's payment method. */
  paymentMode?: 'cod' | 'prepaid' | undefined
  /** What the courier collects at the door; defaults to the parcel's (or order's) value. */
  codAmountPaise?: number | undefined
  /** The courier service picked in the rate table (`CourierRateRow.serviceId`). */
  serviceId?: string | undefined
  /** That service's name as the rate table showed it ("Surface"), kept for the details view. */
  serviceLabel?: string | undefined
  /** The carrier behind the service ("Blue Dart" for a Shiprocket booking); worked out when omitted. */
  carrier?: string | undefined
  /** The merchant's own tracking number, for a courier with `requiresTrackingNumber` (India Post). */
  trackingNumber?: string | undefined
  /** The box packed, picked in the booking flow; omitted, the parcel's own box (parcelBoxPreset). */
  boxPresetId?: string | undefined
  /** The picked courier's price before insurance, kept as its charge when it books that one. */
  quotedChargePaise?: number | undefined
  /** Serial numbers scanned for the lines; a bad one is refused before the courier is called. */
  serials?: PackSerials | undefined
}

/** One parcel of an order and the units it still has to send, by order line. */
async function loadParcel(ctx: StoreContext, orderId: string, fulfillmentOrderId: string) {
  const [parcel] = await ctx.tx
    .select({
      id: fulfillmentOrder.id,
      locationId: fulfillmentOrder.locationId,
      status: fulfillmentOrder.status,
      totalPaise: fulfillmentOrder.totalPaise,
    })
    .from(fulfillmentOrder)
    .where(
      and(
        eq(fulfillmentOrder.id, fulfillmentOrderId),
        eq(fulfillmentOrder.orderId, orderId),
        ne(fulfillmentOrder.status, 'cancelled'),
      ),
    )
  if (!parcel) throw new Error('This parcel is not part of the order, or it was cancelled.')
  const units = await ctx.tx
    .select({
      orderLineId: fulfillmentOrderLine.orderLineId,
      quantity: fulfillmentOrderLine.quantity,
      fulfilledQuantity: fulfillmentOrderLine.fulfilledQuantity,
    })
    .from(fulfillmentOrderLine)
    .where(eq(fulfillmentOrderLine.fulfillmentOrderId, parcel.id))
  const unpacked = new Map<string, number>()
  for (const u of units) {
    const left = u.quantity - u.fulfilledQuantity
    if (left > 0) unpacked.set(u.orderLineId, (unpacked.get(u.orderLineId) ?? 0) + left)
  }
  /* Everything is packed, but its label was cancelled and nothing replaced it: the packed units
     are still waiting on the shelf, so the new booking carries them. */
  if (unpacked.size === 0 && (await rebookableParcels(ctx.tx, orderId)).has(parcel.id)) {
    for (const u of units) {
      if (u.fulfilledQuantity > 0) {
        unpacked.set(u.orderLineId, (unpacked.get(u.orderLineId) ?? 0) + u.fulfilledQuantity)
      }
    }
  }
  return { ...parcel, unpacked }
}

/**
 * A booking that names no service (the merchant picked a courier's plain rate row because its
 * service list failed, or bulk booked by courier only) books one anyway (`plainRowService`): the
 * shopper's saved route on this courier, else the product rule's default route, else the
 * courier's own default. Sent explicitly, so the courier never falls back to its account default.
 * The plain row's name ("Delhivery") gives way to the service's ("Delhivery Surface").
 */
async function withPlainService<
  O extends {
    serviceId?: string | undefined
    serviceLabel?: string | undefined
    carrier?: string | undefined
  },
>(
  ctx: StoreContext,
  provider: ShippingProvider,
  at: {
    orderId: string
    parcel: { id: string } | undefined
    /** The route saved at checkout for this parcel (`deliveryForParcel`). */
    route: NonNullable<OrderDeliveryRoute['route']> | null
  },
  options: O,
): Promise<O> {
  const onCourier = at.route?.providerId === provider.id
  // The product rules are read only when the saved route does not settle it.
  const app = onCourier
    ? null
    : await bookingContext(ctx.tx, ctx.storeId, at.orderId, at.parcel?.id ?? null)
  const service = plainRowService(provider, {
    route: at.route,
    ruleDefault: app ? ruleDefaultRoute(app.rules) : null,
  })
  if (!service) return options
  const asked = options.serviceLabel?.trim()
  const plainName = !asked || asked === provider.label
  return {
    ...options,
    serviceId: service.serviceId,
    ...(plainName && service.serviceLabel ? { serviceLabel: service.serviceLabel } : {}),
    ...(!options.carrier && service.carrier ? { carrier: service.carrier } : {}),
  }
}

export async function createShipmentForOrder(
  ctx: StoreContext,
  provider: ShippingProvider,
  orderId: string,
  requested: CreateShipmentOptions = {},
): Promise<ShipmentRow> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId)).for('update')
  if (!o) throw new Error('order not found')
  // No service picked: the one the shopper chose at checkout ("Calculated by courier").
  let options = withCourierPick(requested, o.shipping, provider.id)
  if (!o.shippingAddressId) throw new Error('order has no shipping address')
  /* A live booking is reused (for the parcel, when one was named); a cancelled label or a
     parcel that came back (RTO) gets a new one. */
  const parcelOnly = options.fulfillmentOrderId
  const earlier = await ctx.tx.select().from(shipment).where(eq(shipment.orderId, orderId))
  const existing = earlier.find(
    (s) =>
      s.status !== 'cancelled' &&
      s.status !== 'rto' &&
      (!parcelOnly || s.fulfillmentOrderId === parcelOnly),
  )
  if (existing) {
    await recordPackedSerials(
      ctx,
      orderId,
      options.serials,
      existing.fulfillmentOrderId ?? undefined,
    )
    return existing
  }
  // A cancelled label booked again: the shopper may hold its old AWB (`shipping_update`).
  const replacesCancelled = earlier.some(
    (s) => s.status === 'cancelled' && (!parcelOnly || s.fulfillmentOrderId === parcelOnly),
  )
  // A held parcel (or, booking the whole order, any held parcel) is not booked until released.
  await assertNotHeld(ctx, o.id, parcelOnly ?? null)
  await assertPackSerials(ctx, o.id, options.serials, { fulfillmentOrderId: parcelOnly })

  const [to] = await ctx.tx.select().from(address).where(eq(address.id, o.shippingAddressId))
  if (!to) throw new Error('shipping address not found')
  const [s] = await ctx.tx.select().from(store).where(eq(store.id, ctx.storeId))
  const settings = parseShippingSettings(s?.shipping)
  const orderLines = await ctx.tx
    .select({
      id: orderLine.id,
      title: orderLine.title,
      variantTitle: orderLine.variantTitle,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
      /* Customs fields, for a parcel going abroad: the HS code as it stood at order time,
         else the variant's own. */
      lineHsCode: orderLine.hsCode,
      variantHsCode: effectiveHsCode,
      countryOfOrigin: variant.countryOfOrigin,
      sku: variant.sku,
      variantWeightGrams: variant.weightGrams,
      boxPresetId: variant.boxPresetId,
      packageLengthCm: variant.packageLengthCm,
      packageWidthCm: variant.packageWidthCm,
      packageHeightCm: variant.packageHeightCm,
    })
    .from(orderLine)
    .leftJoin(variant, eq(variant.id, orderLine.variantId))
    .leftJoin(product, eq(product.id, variant.productId))
    // A line whose variant needs no shipping (a service, a download) never goes to the courier.
    .where(and(eq(orderLine.orderId, orderId), eq(orderLine.requiresShipping, true)))
  /* The parcel's location (the order's, when it ships whole) when it has courier pickup on,
     else Settings › Shipping - unless the merchant picked where it leaves from. */
  await ensureFulfillmentOrders(ctx, o.id)
  let named = parcelOnly ? await loadParcel(ctx, o.id, parcelOnly) : null
  const sole = await soleFulfillmentOrder(ctx, o.id)
  /* Some of the parcel already left (marked shipped by hand, or before an import): its unsent
     units book as a parcel of their own, so this label never carries, or on cancel unpacks,
     what shipped before it. Also after an earlier label on the parcel was cancelled (#2073 again,
     owner 22 Nov 2026). A parcel with nothing unsent (its packed units wait on a cancelled
     label) has nothing to separate and books those packed units as before. */
  const target = named?.id ?? sole
  if (target) {
    const fresh = await separateShippedUnits(ctx, o.id, target)
    if (fresh) named = await loadParcel(ctx, o.id, fresh)
  }
  const parcelId = named?.id ?? sole
  const [parcel] = named
    ? [named]
    : parcelId
      ? await ctx.tx
          .select({
            id: fulfillmentOrder.id,
            locationId: fulfillmentOrder.locationId,
            status: fulfillmentOrder.status,
          })
          .from(fulfillmentOrder)
          .where(eq(fulfillmentOrder.id, parcelId))
      : []
  // A named parcel carries only its own unpacked units; the whole order carries every line.
  const lines = named
    ? orderLines.flatMap((l) => {
        const quantity = named.unpacked.get(l.id) ?? 0
        return quantity > 0 ? [{ ...l, quantity }] : []
      })
    : orderLines
  if (named && lines.length === 0) throw new Error('This parcel has nothing left to ship.')
  if (lines.length === 0) throw new Error('This order has nothing that needs shipping.')
  const shipFrom = await shipFromFor(ctx.tx, {
    taxOrigin: o.taxOrigin,
    locationId: options.pickupLocationId ?? parcel?.locationId,
    storeAddress: options.pickupLocationId === null,
    settings,
    storeName: s?.name ?? '',
  })
  /* The box packed, for the packing snapshot: the one named, else the box whose size the packer
     picked in the booking flow, else the parcel's own box (parcelBoxPreset). */
  const picked = options.dimensionsCm
  const box =
    settings.boxPresets.find((b) => b.id === options.boxPresetId) ??
    (picked
      ? settings.boxPresets.find(
          (b) =>
            b.lengthCm === picked.length &&
            b.widthCm === picked.width &&
            b.heightCm === picked.height,
        )
      : undefined) ??
    parcelBoxPreset(lines, settings.boxPresets)
  // That box's packing (carton, bubble wrap, invoice) is added to the products' weight.
  const packingGrams = box?.weightGrams ?? 0
  /* A product/variant's own package (custom dims, or one of the store's named boxes) is used
     when every sellable line agrees on one; its volumetric weight is compared against the
     actual weight, as couriers bill by whichever is greater. The merchant's own weight or
     dimensions from the booking panel win outright, as before. */
  const parcelPackage = options.dimensionsCm
    ? {
        lengthCm: options.dimensionsCm.length,
        widthCm: options.dimensionsCm.width,
        heightCm: options.dimensionsCm.height,
      }
    : resolveParcelPackage(lines, settings.boxPresets)
  const weightGrams =
    options.weightGrams ||
    effectiveWeightGrams(
      resolveParcelWeightGrams(lines, packingGrams),
      options.dimensionsCm ? null : parcelPackage,
    )
  // A parcel that is the whole order is worth the order; one of several, its own share (the
  // value the Create shipment drawer prices insurance on).
  const valuePaise = declaredValuePaise({
    parcelId: named?.id ?? null,
    parcelTotalPaise: named?.totalPaise ?? null,
    soleParcelId: sole,
    orderTotalPaise: o.totalPaise,
    linesPaise: () => lines.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0),
  })
  const paymentMode = options.paymentMode ?? (o.paymentMethod === 'cod' ? 'cod' : 'prepaid')
  const codAmountPaise = paymentMode === 'cod' ? (options.codAmountPaise ?? valuePaise) : 0
  const threshold = settings.policy.insuranceThresholdPaise
  // The Delivery options app's route: what the shopper paid for (insured or not) and who carries it.
  // A parcel of a split cart (named, or the only one left) books the courier quoted for it.
  const delivery = deliveryForParcel(o.shipping?.delivery ?? null, parcel)
  const route = delivery?.route ?? null
  if (!options.serviceId) {
    options = await withPlainService(ctx, provider, { orderId: o.id, parcel, route }, options)
  }
  const onRoute =
    route !== null &&
    route.providerId === provider.id &&
    route.serviceId === (options.serviceId ?? '')
  const insured =
    options.insured ??
    ((onRoute && delivery?.insured === true) || (threshold > 0 && valuePaise >= threshold))
  const carrier =
    options.carrier?.trim() ||
    (onRoute ? route.carrier : bookedCarrier(provider, options.serviceLabel))
  // Insurance cost, for the margin: worked out before the courier call, so no AWB lacks its row.
  const insurancePaise = await bookingInsurancePaise(ctx.tx, ctx.storeId, {
    orderId: o.id,
    fulfillmentOrderId: named?.id ?? null,
    provider,
    service: options,
    valuePaise,
    insured,
  })

  const typedAwb = options.trackingNumber?.trim()
  // The merchant's own number (India Post) on another order is refused, never booked twice.
  if (typedAwb) await assertWaybillFree(ctx, { provider: provider.id, waybill: typedAwb, orderId })
  // Sent to this courier earlier as a pending order (order push, or left in its panel by a
  // failed booking): book that one when the whole order ships, so its panel never has two.
  const wholeOrder = !named || named.id === sole
  const pushed = wholeOrder ? await courierOrderFor(ctx, o.id, provider.id) : undefined
  const invoice = await issuedInvoice(ctx, o.id, parcelId ?? null)
  // Abroad, customs is told what the GST invoice says the goods sold for; insurance is not.
  const declared = isDomesticCountry(to.country)
    ? null
    : await customsValues(ctx, { orderId: o.id, parcelId: parcelId ?? null, invoice }, lines)
  // Continues an order this courier saved for this parcel on an earlier try, never a second one.
  const result = await bookWithMemory(ctx, provider, o.status, parcelId ?? null, {
    ...(pushed ? { pushed } : {}),
    /* "Send to courier panel when booking fails": only for the whole order, the one booking that
       finds such an order again (`courierOrderFor`). */
    ...(wholeOrder && settings.policy.sendToPanelOnFailure ? { keepUnbookedOnFailure: true } : {}),
    orderId: o.id,
    orderNumber: o.number,
    ...(invoice ? { invoiceNumber: invoice.number } : {}),
    shipmentNumber: await courierShipmentNumber(ctx, o.id, provider.id, Boolean(pushed)),
    usedOrderRefs: await courierOrderRefsUsed(ctx, o.id, provider.id),
    to: {
      name: to.name,
      line1: to.line1,
      line2: to.line2 ?? undefined,
      city: to.city,
      state: to.stateCode,
      pincode: to.pincode,
      country: to.country,
      phone: to.phone,
      ...(o.email ? { email: o.email } : {}),
    },
    from: shipFrom.address,
    ...(shipFrom.pickupLocationName ? { pickupLocationName: shipFrom.pickupLocationName } : {}),
    lines: lines.map((l) => ({
      title: [l.title, l.variantTitle !== 'Default' ? l.variantTitle : null]
        .filter(Boolean)
        .join(' / '),
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      ...customsFields(l, declared?.get(l.id)),
    })),
    paymentMode,
    codAmountPaise,
    valuePaise,
    insured,
    weightGrams,
    ...(options.serviceId ? { serviceId: options.serviceId } : {}),
    serviceLabel: options.serviceLabel?.trim() || undefined,
    ...(options.quotedChargePaise != null ? { quotedPricePaise: options.quotedChargePaise } : {}),
    ...(options.trackingNumber ? { trackingNumber: options.trackingNumber } : {}),
    ...(parcelPackage
      ? {
          dimensionsCm: {
            length: parcelPackage.lengthCm,
            width: parcelPackage.widthCm,
            height: parcelPackage.heightCm,
          },
        }
      : {}),
    ...(s?.gstin ? { exporterGstin: s.gstin } : {}),
  })
  if (pushed) await markCourierOrderBooked(ctx, o.id, provider.id)
  if (route && !onRoute) await noteOffRoute(ctx, o.id, route, provider.label, options.serviceLabel)
  // What the courier booked, not only what was picked (#2082: Blue Dart for an Amazon pick).
  const truth = bookedCourier(provider, options, result)
  if (truth.swapped) await noteCourierSwapped(ctx, o.id, provider, truth.swapped)

  // The consignment carries its parcel: the named one, or the order's only one.
  const shipmentId = newId()
  const [row] = await ctx.tx
    .insert(shipment)
    .values({
      id: shipmentId,
      storeId: ctx.storeId,
      orderId: o.id,
      fulfillmentOrderId: parcelId,
      provider: provider.id,
      waybill: result.waybill,
      providerRef: result.providerRef ?? null,
      /* A label behind the courier's key (Delhivery) is served by the admin's own route, which
         fetches it server-side; the courier's link would answer 401 in a browser. */
      labelUrl:
        result.labelUrl ??
        (result.labelViaProvider && !result.labelDocument && !result.documents?.length
          ? storedLabelUrl(shipmentId)
          : null),
      trackingUrl: result.trackingUrl ?? null,
      paymentMode,
      codAmountPaise,
      // What the courier was told: the location's own name, else its account default.
      pickupLocationName:
        shipFrom.pickupLocationName ?? provider.defaultPickupLocationName ?? shipFrom.address.name,
      serviceLabel: truth.serviceLabel,
      carrier: truth.carrier ?? carrier,
      weightGrams,
      lengthCm: parcelPackage?.lengthCm ?? null,
      widthCm: parcelPackage?.widthCm ?? null,
      heightCm: parcelPackage?.heightCm ?? null,
      insured,
      insurancePaise,
      declaredValuePaise: valuePaise,
      // Its booking's charge, else the quote for the courier booked; Profit can still override.
      courierChargePaise: truth.courierChargePaise,
      // Packing as it costs today, so a later box price change never moves this order's profit.
      packingCostPaise: box?.costPaise ?? null,
      boxPresetId: box?.id ?? null,
    })
    .returning()
  if (!row) throw new Error('could not record shipment')
  // How the booking went, when staff should know (RapidShyp: "Booked as 2580-1 ...").
  if (result.bookingNote) await noteBooking(ctx, o.id, result.bookingNote)
  // A later step of the booking moved it to a new AWB (RapidShyp's schedule_pickup, #2503).
  if (result.awbChangedFrom) {
    await noteAwbChanged(ctx, o.id, provider.label, {
      from: result.awbChangedFrom,
      to: row.waybill,
    })
  }
  /* A courier that hands back the PDF itself (Blue Dart, DTDC) or several (DHL Express, FedEx:
     label and commercial invoice, joined label-first): kept privately, linked by id. The
     booking stands even if storage fails: the AWB is real, and the label can be reprinted
     from the courier's own site. */
  // Scheduled by the courier at booking (RapidShyp): on a pickup, so To be picked up lists it.
  let booked = result.pickupScheduled ? await recordPickupAtBooking(ctx, provider, row) : row
  const labelDocument = result.labelUrl
    ? undefined
    : (result.labelDocument ??
      (result.documents?.length
        ? await shipmentDocumentsAsLabel(result.documents).catch(() => null)
        : null))
  if (labelDocument) {
    const labelUrl = await storeShippingLabel(ctx, booked.id, labelDocument)
    if (labelUrl) {
      const [withLabel] = await ctx.tx
        .update(shipment)
        .set({ labelUrl })
        .where(eq(shipment.id, row.id))
        .returning()
      booked = withLabel ?? booked
    }
  }
  // The label exists, so the parcel ships: its lines (every line, for the whole order) are
  // packed and leave stock, and the recompute (inside) derives the fulfilment status.
  if (named) await fulfilParcelLines(ctx, o.id, named.id, options.serials)
  else await fulfilRemainingLines(ctx, o.id, { serials: options.serials })
  await recomputeOrderStatuses(ctx, o.id)
  if (replacesCancelled) {
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'shipment.tracking_updated', {
      orderId: o.id,
      shipmentId: booked.id,
    })
  }
  return booked
}

/** How long a lost parcel is still asked about: the courier may find it (owner, 18 Nov 2026). */
const LOST_TRACK_DAYS = 30

/**
 * Shipments still moving, for the tracking job, and lost parcels for `LOST_TRACK_DAYS` after
 * they were lost, so one the courier finds moves on by itself (delivered, or back as RTO).
 */
export async function listOpenShipments(ctx: StoreContext): Promise<ShipmentRow[]> {
  return ctx.tx
    .select()
    .from(shipment)
    .where(
      or(
        inArray(shipment.status, [...OPEN_SHIPMENT_STATUSES]),
        and(
          eq(shipment.status, 'lost'),
          gte(shipment.lostAt, sql`now() - make_interval(days => ${LOST_TRACK_DAYS})`),
        ),
      ),
    )
}
