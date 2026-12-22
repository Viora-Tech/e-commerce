import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  address,
  collection,
  giftCard,
  newId,
  order,
  orderLine,
  product,
  store,
  variant,
} from './schema'
import { shipment } from './shipping-schema'

/* Returns: a shopper's return request or a courier's RTO, and the order lines it covers. */

const id = () => uuid('id').primaryKey().$defaultFn(newId)
const storeId = () =>
  uuid('store_id')
    .notNull()
    .references(() => store.id)
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

const RETURN_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'in_transit',
  'received',
  'resolved',
  'cancelled',
] as const
const RETURN_KINDS = ['return', 'rto', 'exchange', 'warranty'] as const
const RETURN_RESOLUTIONS = [
  'refund',
  'exchange',
  'store_credit',
  'reship',
  'none',
  'repair',
  'send_back',
] as const

/**
 * What staff offered when the size an exchange asked for sold out, and the customer's answer.
 * `variantId` for another size, `expectedOn` (`YYYY-MM-DD`) when they wait for stock.
 */
export type ExchangeOffer = {
  choice: 'variant' | 'wait' | 'store_credit' | 'refund'
  variantId: string | null
  expectedOn: string | null
  sentAt: string
  answer: 'yes' | 'no' | null
  answeredAt: string | null
}

/**
 * A shopper's request to send items back (`kind = return`), or a parcel the
 * courier brought back undelivered (`kind = rto`, created from tracking), a swap for
 * another size (`exchange`) or a warranty claim (`warranty`), both since 0304. One
 * row per request; the lines say which order lines and how many. A timestamp
 * per step drives the status timeline shoppers and staff see.
 *
 * Shape follows Saleor's order-return and Medusa's return models (BSD-3 / MIT):
 * a request with its own lines, separate from refunds and fulfilments. No code copied.
 */
export const returnRequest = pgTable(
  'return_request',
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => order.id),
    /** Per-store running number, shown as R-12. */
    number: integer('number').notNull(),
    kind: text('kind', { enum: RETURN_KINDS }).notNull().default('return'),
    status: text('status', { enum: RETURN_STATUSES }).notNull().default('requested'),
    /** Reason code from the store's policy list (`@commerce/core/returns`). Null on RTO. */
    reason: text('reason'),
    customerNote: text('customer_note'),
    /** Public URLs of photos the shopper attached. */
    photos: text('photos').array().notNull().default([]),
    /** Links the shopper pasted for proof too big to upload (Google Drive, YouTube...). */
    links: text('links').array().notNull().default([]),
    /** Why the merchant rejected it, shown to the shopper. */
    decisionNote: text('decision_note'),
    resolution: text('resolution', { enum: RETURN_RESOLUTIONS }),
    refundAmountPaise: integer('refund_amount_paise'),
    /** Refund rows written for this return (one per payment the money went back to). */
    refundIds: uuid('refund_ids').array().notNull().default([]),
    giftCardId: uuid('gift_card_id').references(() => giftCard.id, { onDelete: 'set null' }),
    /** The draft order that sends the replacement for an exchange. */
    exchangeOrderId: uuid('exchange_order_id').references(() => order.id, { onDelete: 'set null' }),
    /** The new shipment when an RTO parcel is sent out again. */
    reshipShipmentId: uuid('reship_shipment_id').references(() => shipment.id, {
      onDelete: 'set null',
    }),
    /** For RTO: the shipment that came back. */
    shipmentId: uuid('shipment_id').references(() => shipment.id, { onDelete: 'set null' }),
    /** Put the items back in stock when received (defaults from the store policy). */
    restock: boolean('restock').notNull().default(true),
    restockedAt: timestamp('restocked_at', { withTimezone: true }),
    /** Condition check on arrival. */
    condition: text('condition', { enum: ['good', 'damaged', 'used'] }),
    conditionNote: text('condition_note'),
    /** `courier` = reverse pickup booked with a courier; `customer` = the shopper sends it. */
    pickupMethod: text('pickup_method', { enum: ['courier', 'customer'] }),
    pickupProvider: text('pickup_provider'),
    pickupWaybill: text('pickup_waybill'),
    pickupLabelUrl: text('pickup_label_url'),
    /** What the shopper asked for: money back, store credit, or the same item in another variant. */
    preferredResolution: text('preferred_resolution', {
      enum: ['refund', 'exchange', 'store_credit'],
    }),
    /** Approved by the store's auto-approve rule (Settings → Returns), not by a person. */
    autoApproved: boolean('auto_approved').notNull().default(false),
    /** What the courier charged for an RTO, typed by the merchant. */
    courierCostPaise: integer('courier_cost_paise'),
    requestedBy: text('requested_by', { enum: ['customer', 'merchant', 'system'] })
      .notNull()
      .default('customer'),
    /** Where to collect from when the shopper picked another saved address; null = the order's. */
    addressId: uuid('address_id').references(() => address.id, { onDelete: 'set null' }),
    /** How the shopper wants to send it back; staff still arrange it (`pickupMethod`). */
    wantedPickup: text('wanted_pickup', { enum: ['courier', 'customer'] }),
    /** Exchange: the new item kept off sale, released on expiry, decline or when it is sent. */
    heldStock:
      jsonb('held_stock').$type<{ variantId: string; locationId: string; quantity: number }[]>(),
    heldUntil: timestamp('held_until', { withTimezone: true }),
    /** Exchange: what staff offered when the wanted size sold out. */
    offer: jsonb('offer').$type<ExchangeOffer>(),
    /** The exchange fee, or the price of a repair outside the warranty. Null or 0: free. */
    feePaise: integer('fee_paise'),
    /** When staff noted the fee as paid: a note, not a payment row. */
    feePaidAt: timestamp('fee_paid_at', { withTimezone: true }),
    /** Warranty claim: the serial number typed on the form, and one short video. */
    serialNumber: text('serial_number'),
    videoUrl: text('video_url'),
    /** Warranty claim: what staff found when they tested the item (`testNote` is staff only). */
    testResult: text('test_result', { enum: ['fault', 'no_fault', 'not_covered'] }),
    testNote: text('test_note'),
    testedAt: timestamp('tested_at', { withTimezone: true }),
    /** Warranty claim: the same item on its way back to the customer (repaired, or not accepted). */
    sentBackCourier: text('sent_back_courier'),
    sentBackWaybill: text('sent_back_waybill'),
    sentBackAt: timestamp('sent_back_at', { withTimezone: true }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    pickupArrangedAt: timestamp('pickup_arranged_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('return_request_store_number').on(t.storeId, t.number),
    index('return_request_store_status').on(t.storeId, t.status, t.requestedAt),
    index('return_request_order').on(t.orderId),
    /* One RTO task per returned shipment and order it carried (a shared box opens one per
       order): re-applying the same tracking scan is a no-op. */
    uniqueIndex('return_request_rto_shipment')
      .on(t.shipmentId, t.orderId)
      .where(sql`${t.kind} = 'rto'`),
    check(
      'return_request_status_check',
      sql`${t.status} in ('requested', 'approved', 'rejected', 'in_transit', 'received', 'resolved', 'cancelled')`,
    ),
    check('return_request_kind_check', sql`${t.kind} in ('return', 'rto', 'exchange', 'warranty')`),
    /* The replacement order of an exchange or claim finds its request (GST queue, profit). */
    index('return_request_exchange_order')
      .on(t.exchangeOrderId)
      .where(sql`${t.exchangeOrderId} is not null`),
    /* The worker's sweep for held stock whose days are over. */
    index('return_request_held').on(t.heldUntil).where(sql`${t.heldStock} is not null`),
  ],
)

/** Which order lines, and how many units, a return covers. */
export const returnRequestLine = pgTable(
  'return_request_line',
  {
    id: id(),
    storeId: storeId(),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequest.id),
    orderLineId: uuid('order_line_id')
      .notNull()
      .references(() => orderLine.id),
    quantity: integer('quantity').notNull(),
    /** Units put back in stock so far; a second restock click moves nothing. */
    restockedQuantity: integer('restocked_quantity').notNull().default(0),
    /** The variant the shopper wants instead (an exchange for another size); null for money back. */
    exchangeVariantId: uuid('exchange_variant_id').references(() => variant.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    index('return_request_line_request').on(t.returnRequestId),
    index('return_request_line_order_line').on(t.orderLineId),
    check('return_request_line_quantity_check', sql`${t.quantity} > 0`),
  ],
)

/**
 * "What customers can ask for" (Settings → Returns, 0304, widened in 0320): for one brand
 * (`product.vendor`), one collection or one product, how long the warranty runs (or none) and
 * whether a refund and an exchange are allowed. A product's rule beats its collection's, which
 * beats its brand's (`aftercareRuleFor` in core).
 */
export const warrantyRule = pgTable(
  'warranty_rule',
  {
    id: id(),
    storeId: storeId(),
    kind: text('kind', { enum: ['brand', 'product', 'collection'] }).notNull(),
    /** The brand, as `product.vendor` spells it. */
    brand: text('brand'),
    productId: uuid('product_id').references(() => product.id, { onDelete: 'cascade' }),
    /** Since 0320: every product in this collection. */
    collectionId: uuid('collection_id').references(() => collection.id, { onDelete: 'cascade' }),
    /** Null (with `unit` null) or 0: no warranty. */
    length: integer('length'),
    unit: text('unit', { enum: ['days', 'months', 'years'] }),
    askSerial: boolean('ask_serial').notNull().default(false),
    /** Since 0320: the customer may ask for money back on these items. */
    refundAllowed: boolean('refund_allowed').notNull().default(true),
    /** Since 0320: the customer may ask for another size or colour (when exchanges are on). */
    exchangeAllowed: boolean('exchange_allowed').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('warranty_rule_brand')
      .on(t.storeId, sql`lower(${t.brand})`)
      .where(sql`${t.kind} = 'brand'`),
    uniqueIndex('warranty_rule_product')
      .on(t.storeId, t.productId)
      .where(sql`${t.kind} = 'product'`),
    uniqueIndex('warranty_rule_collection').on(t.collectionId).where(sql`${t.kind} = 'collection'`),
    check(
      'warranty_rule_target',
      sql`(${t.kind} = 'brand' and ${t.brand} is not null and ${t.productId} is null and ${t.collectionId} is null) or (${t.kind} = 'product' and ${t.productId} is not null and ${t.brand} is null and ${t.collectionId} is null) or (${t.kind} = 'collection' and ${t.collectionId} is not null and ${t.brand} is null and ${t.productId} is null)`,
    ),
    check('warranty_rule_length', sql`${t.length} is null or ${t.length} >= 0`),
  ],
)

/**
 * The shop's own claim to the brand for a faulty item (0304). Staff contact the brand themselves;
 * this keeps track of what was asked, when, and what the brand answered. Customers never see it.
 */
export const brandClaim = pgTable(
  'brand_claim',
  {
    id: id(),
    storeId: storeId(),
    returnRequestId: uuid('return_request_id')
      .notNull()
      .references(() => returnRequest.id, { onDelete: 'cascade' }),
    brand: text('brand').notNull(),
    status: text('status', { enum: ['waiting', 'approved', 'declined'] })
      .notNull()
      .default('waiting'),
    askedPaise: integer('asked_paise').notNull(),
    /** The brand's own number for the claim. */
    claimNumber: text('claim_number'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    creditPaise: integer('credit_paise'),
    creditMethod: text('credit_method', {
      enum: ['next_purchase_order', 'bank_transfer', 'new_item', 'other'],
    }),
    declineReason: text('decline_reason'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('brand_claim_return').on(t.returnRequestId),
    index('brand_claim_store_status').on(t.storeId, t.status, t.sentAt),
    check(
      'brand_claim_money',
      sql`${t.askedPaise} >= 0 and (${t.creditPaise} is null or ${t.creditPaise} >= 0)`,
    ),
  ],
)
