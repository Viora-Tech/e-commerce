import { settingsSecret } from '@commerce/config'
import { PARCEL_SPLIT_REASONS, permissions, splitFulfillmentOrder } from '@commerce/core'
import { dayKey } from '@commerce/dates'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { BULK_MAX, can, heavy, PAGE_SIZE_MAX, SEARCH_MAX } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import { prepareShipments, quoteShipments } from '../services/create-shipment.service'
import { indiaPostLabel, recordShipmentStatus } from '../services/india-post.service'
import { listNdrQueue } from '../services/ndr-queue.service'
import { listReadyToShip } from '../services/ready-to-ship.service'
import {
  actOnNdr,
  createManifestForStore,
  listManifestsForStore,
  listNdrForStore,
  listPickupOptionsForStore,
  listPickupsForStore,
  listUnpickedForStore,
  listWalletCards,
  recordWallet,
  refreshWallet,
  resolveOrderNumbers,
  schedulePickupForStore,
} from '../services/shipments-operations.service'
import {
  bulkBookShipments,
  listShipments,
  SHIPMENT_NDR_STATUSES,
  shipmentCounts,
} from '../services/shipments-workspace.service'
import {
  editShipmentTracking,
  shipmentDetails,
  shipmentLabelFile,
} from '../services/shipping.service'
import { courierChargeProcedures } from './shipments-charges'
import { courierAppProcedures, pickupTime } from './shipments-courier'
import { lostParcelProcedures } from './shipments-lost'
import { printProcedures } from './shipments-print'
import { trackingNumberInput } from './tracking-input'

const ndrAction = z.enum(['reattempt', 'change_address', 'rto'])

const manualStatus = z.enum([
  'created',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'rto',
])

const dimensionsCm = z.object({
  length: z.number().min(1),
  width: z.number().min(1),
  height: z.number().min(1),
})

/**
 * The shared Shipments workspace (Orders → Shipments): every shipment across every courier, bulk
 * booking, pickups and manifests, the NDR queue, the wallet card and lost parcels. Order-level
 * book/refresh/cancel stay on `orders.*` (the per-order panel); this is the cross-order view.
 */
export const shipmentsRouter = {
  list: can(permissions.ORDERS_READ)
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        search: z.string().trim().max(SEARCH_MAX).optional(),
        status: z.array(z.string()).optional(),
        /** Booked (false) or To be picked up (true): whether the label is on a pickup. */
        onPickup: z.boolean().optional(),
        /** The filter panel's Delivery problem: the shipments' NDR states. */
        ndrStatus: z
          .array(z.enum(SHIPMENT_NDR_STATUSES))
          .max(SHIPMENT_NDR_STATUSES.length)
          .optional(),
        /** The filter panel's Courier. */
        provider: z.string().trim().min(1).max(60).optional(),
        bookedFrom: z.iso.datetime().optional(),
        bookedTo: z.iso.datetime().optional(),
        paymentMethod: z.enum(['cod', 'prepaid']).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return listShipments(context.tx, input, shipping)
    }),

  /**
   * One booked shipment for its details view: courier and service, AWB, status, COD or
   * prepaid, package, pickup, the label link the admin may open, and whether it can still be
   * cancelled (and why not).
   */
  get: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return shipmentDetails(context.tx, shipping, input.id)
    }),

  /**
   * A shipment's label PDF for the admin's `/api/shipments/<id>/label` route: the copy kept in
   * the store's private storage (Blue Dart, DTDC, DHL Express, FedEx), else the courier's own,
   * fetched server-side with the store's saved key (Delhivery), so the key never reaches the
   * browser. Rows are read under the caller's store, so another store's id finds nothing.
   */
  label: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      const bytes = await shipmentLabelFile(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.id,
      )
      if (!bytes)
        throw new ORPCError('NOT_FOUND', { message: 'No label on file for this shipment.' })
      return new File([bytes as Uint8Array<ArrayBuffer>], `label-${input.id}.pdf`, {
        type: 'application/pdf',
      })
    }),

  ...printProcedures,

  /** Rows per Shipments tab plus the summary line; `provider`: one courier's (its app's page). */
  counts: can(permissions.ORDERS_READ)
    .input(z.object({ provider: z.string().trim().min(1).max(60).optional() }).optional())
    .handler(({ context, input }) => shipmentCounts(context.tx, new Date(), input?.provider)),

  ...courierAppProcedures,
  ...lostParcelProcedures,
  ...courierChargeProcedures,

  /** Ready to ship tab: paid, unfulfilled orders - the main Shopify-style booking flow. */
  readyToShip: can(permissions.ORDERS_READ)
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        search: z.string().trim().max(SEARCH_MAX).optional(),
      }),
    )
    .handler(({ context, input }) => listReadyToShip(context.tx, input)),

  resolveOrderNumbers: can(permissions.ORDERS_READ)
    .input(z.object({ numbers: z.array(z.number().int()).min(1).max(200) }))
    .handler(({ context, input }) => resolveOrderNumbers(context.tx, input.numbers)),

  bulkBook: can(permissions.ORDERS_FULFIL)
    .use(heavy('bulk'))
    .input(
      z.object({
        orderIds: z.array(z.uuid()).min(1).max(BULK_MAX),
        weightGrams: z.number().int().min(1).optional(),
        dimensionsCm: dimensionsCm.optional(),
        insured: z.boolean().optional(),
        /** orderId -> providerId. Orders left out book with the store's default courier rule. */
        courierOverrides: z.record(z.uuid(), z.string().min(1)).optional(),
        /** orderId -> the courier's service picked for it; absent books the courier's default. */
        serviceOverrides: z.record(z.uuid(), z.string().min(1).max(64)).optional(),
        /** orderId -> that service's name as the rate table showed it, for refusal messages. */
        serviceLabels: z.record(z.uuid(), z.string().trim().min(1).max(80)).optional(),
        /** orderId -> the parcel quoted for it; it books that parcel on its own route. */
        parcelIds: z.record(z.uuid(), z.uuid()).optional(),
        /** orderId -> what the merchant changed for that order alone (bulk drawer's Edit popup):
         *  its weight and box, how it is paid, its insurance. Beats the batch-wide values. */
        perOrder: z
          .record(
            z.uuid(),
            z.object({
              weightGrams: z.number().int().min(1).optional(),
              dimensionsCm: dimensionsCm.optional(),
              paymentMode: z.enum(['cod', 'prepaid']).optional(),
              insured: z.boolean().optional(),
              /** The picked row's price before insurance, kept as the courier charge. */
              quotedChargePaise: z.number().int().min(0).optional(),
              /** Cash to collect when only part of the parcel ships (its share of the value). */
              codAmountPaise: z.number().int().min(0).optional(),
              /** Part of the parcel ships: every line of the quoted parcel (`parcelIds`) with
               *  how many go now. The parcel is split first; the rest stays in To ship. */
              keep: z
                .array(z.object({ orderLineId: z.uuid(), quantity: z.number().int().min(0) }))
                .min(1)
                .max(500)
                .optional(),
              splitReason: z.enum(PARCEL_SPLIT_REASONS).optional(),
              /** "Tell the customer it ships in parts": queues the `order_split` message. */
              notifyCustomer: z.boolean().optional(),
            }),
          )
          .optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return bulkBookShipments(context.tx, context.scope.storeId, shipping, settingsSecret(), {
        ...input,
        author: context.session.user.email,
      })
    }),

  /** Create shipment, step 1: each order's parcels (items, weight, box, pickup place, COD)
   *  and the store's couriers, boxes and pickup places. Reads only; no courier is called. */
  /** Partial shipment: the parcel keeps `keep`; the rest becomes a new parcel (Part 2). */
  splitParcel: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        orderId: z.uuid(),
        fulfillmentOrderId: z.uuid(),
        keep: z
          .array(z.object({ orderLineId: z.uuid(), quantity: z.number().int().min(0) }))
          .min(1)
          .max(500),
        /** Why the rest waits (the Reason select). */
        reason: z.enum(PARCEL_SPLIT_REASONS).optional(),
        /** "Tell the customer it ships in 2 parts": queues the `order_split` message. */
        notifyCustomer: z.boolean().optional(),
      }),
    )
    .handler(({ context, input }) =>
      splitFulfillmentOrder(
        { tx: context.tx, storeId: context.scope.storeId },
        input.orderId,
        input.fulfillmentOrderId,
        input.keep,
        {
          reason: input.reason,
          notifyCustomer: input.notifyCustomer,
          author: context.session.user.email,
        },
      ),
    ),

  prepare: can(permissions.ORDERS_READ)
    .input(z.object({ orderIds: z.array(z.uuid()).min(1).max(BULK_MAX) }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return prepareShipments(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.orderIds,
      )
    }),

  /** Create shipment, step 2: every connected courier's price, delivery date and COD support
   *  per parcel, with Cheapest / Fastest / Recommended. One courier's failure is its own row. */
  quote: can(permissions.ORDERS_READ)
    .use(heavy('bulk'))
    .input(
      z.object({
        parcels: z
          .array(
            z.object({
              orderId: z.uuid(),
              fulfillmentOrderId: z.guid().nullish(),
              pickupLocationId: z.uuid().nullish(),
              weightGrams: z.number().int().min(1).optional(),
              dimensionsCm: dimensionsCm.optional(),
              paymentMode: z.enum(['cod', 'prepaid']).optional(),
              declaredValuePaise: z.number().int().min(0).optional(),
            }),
          )
          .min(1)
          .max(BULK_MAX),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return quoteShipments(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.parcels,
      )
    }),

  schedulePickup: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        shipmentIds: z.array(z.uuid()).min(1).max(500),
        /** "YYYY-MM-DD", today or later in India (couriers never collect on a past day). */
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine((d) => d >= dayKey(new Date()), 'Pick today or a later day for the pickup.'),
        timeFrom: pickupTime,
        timeTo: pickupTime.optional(),
        /** "Add to pickup": a booked pickup to add these parcels to. */
        joinPickupId: z.uuid().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return schedulePickupForStore(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input,
      )
    }),

  listPickups: can(permissions.ORDERS_READ).handler(({ context }) =>
    listPickupsForStore(context.tx, context.scope.storeId),
  ),

  listUnpicked: can(permissions.ORDERS_READ).handler(async ({ context }) => {
    const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
    return listUnpickedForStore(context.tx, context.scope.storeId, shipping)
  }),

  /** The Create pickup drawer: per courier and place, the parcels still without a pickup and
   *  the pickups already booked there (Figma 905:8280, 906:8464). */
  listPickupOptions: can(permissions.ORDERS_READ)
    .input(z.object({ shipmentIds: z.array(z.uuid()).min(1).max(500) }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return listPickupOptionsForStore(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.shipmentIds,
      )
    }),

  createManifest: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        pickupId: z.uuid().optional(),
        shipmentIds: z.array(z.uuid()).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return createManifestForStore(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input,
      )
    }),

  listManifests: can(permissions.ORDERS_READ).handler(({ context }) =>
    listManifestsForStore(context.tx, context.scope.storeId),
  ),

  listNdr: can(permissions.ORDERS_READ).handler(({ context }) =>
    listNdrForStore(context.tx, context.scope.storeId),
  ),

  /** Failed deliveries waiting on a decision, with the shopper's phone and what the courier takes (merchant app). */
  listNdrQueue: can(permissions.ORDERS_READ)
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return listNdrQueue(context.tx, context.scope.storeId, shipping, settingsSecret(), input)
    }),

  ndrAction: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        shipmentId: z.uuid(),
        action: ndrAction,
        name: z.string().optional(),
        phone: z.string().optional(),
        address: z.string().optional(),
        comment: z.string().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return actOnNdr(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input,
        context.session.user.email,
      )
    }),

  /** One card per connected courier - each has its own account and balance. */
  wallets: can(permissions.ORDERS_READ).handler(async ({ context }) => {
    const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
    return listWalletCards(context.tx, context.scope.storeId, shipping, settingsSecret())
  }),

  refreshWallet: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        providerId: z.string().min(1),
        lowBalanceThresholdPaise: z.number().int().min(0).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return refreshWallet(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.providerId,
        input.lowBalanceThresholdPaise,
      )
    }),

  /**
   * Correct a shipment's tracking number, courier or tracking link. A courier-booked one only
   * while on its way (a courier may move a parcel to a new AWB); its old tracking is cleared. The
   * timeline records it, and the customer gets "Shipping update" once they had the shipped message.
   */
  updateTracking: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        shipmentId: z.uuid(),
        // May be empty when the tracking link carries the AWB; core reads it from the link.
        waybill: trackingNumberInput,
        courier: z.string().trim().max(80).optional(),
        trackingUrl: z.union([z.url().max(500), z.literal('')]).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      const { shipmentId, ...edit } = input
      return editShipmentTracking(
        context.tx,
        context.scope.storeId,
        shipping,
        shipmentId,
        edit,
        context.session.user.email,
      )
    }),

  /**
   * A status set by hand, for a courier with no tracking feed (India Post): appended to the
   * shipment's timeline and applied like a scan (delivered closes the order, RTO opens its task).
   */
  recordStatus: can(permissions.ORDERS_FULFIL)
    .input(
      z.object({
        shipmentId: z.uuid(),
        status: manualStatus,
        description: z.string().trim().min(1).max(200),
        location: z.string().trim().max(120).optional(),
        at: z.iso.datetime({ offset: true }).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      const { shipmentId, ...event } = input
      return recordShipmentStatus(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        shipmentId,
        event,
      )
    }),

  /** Our own India Post address label (Code 128 article number), as a PDF. */
  indiaPostLabel: can(permissions.ORDERS_READ)
    .input(z.object({ waybill: z.string().trim().min(1).max(40) }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      const label = await indiaPostLabel(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.waybill.toUpperCase(),
      )
      return new File([label.bytes as Uint8Array<ArrayBuffer>], label.name, {
        type: 'application/pdf',
      })
    }),

  recordWalletBalance: can(permissions.ORDERS_FULFIL)
    .input(z.object({ providerId: z.string().min(1), balancePaise: z.number().int().min(0) }))
    .handler(async ({ context, input }) => {
      const { shipping } = await storeRegistries(context.tx, context.scope.storeId)
      return recordWallet(
        context.tx,
        context.scope.storeId,
        shipping,
        settingsSecret(),
        input.providerId,
        input.balancePaise,
      )
    }),
}
