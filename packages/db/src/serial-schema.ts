import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { purchaseOrder, purchaseOrderLine, purchaseOrderReceipt } from './purchasing-schema'
import { returnRequest } from './returns-schema'
import { fulfillmentOrder, location, newId, order, orderLine, store, variant } from './schema'

/** Where a unit is now. `sold` reads "With customer" on screen. */
const SERIAL_UNIT_STATUSES = ['in_stock', 'sold', 'returned', 'replaced', 'written_off'] as const

/**
 * One physical unit with its own serial number (0310, docs/design/serial-numbers.md), for
 * products with `product.track_serials` on. It records stock changes and never makes one:
 * `inventory_level` stays the only count. Written by `@commerce/core` serials/ only.
 */
export const serialUnit = pgTable(
  'serial_unit',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id, { onDelete: 'cascade' }),
    /** As scanned. */
    serial: text('serial').notNull(),
    /** Trimmed, upper case, no spaces: what a scan is matched on. */
    serialKey: text('serial_key').notNull(),
    status: text('status', { enum: SERIAL_UNIT_STATUSES }).notNull().default('in_stock'),
    locationId: uuid('location_id').references(() => location.id, { onDelete: 'set null' }),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLine.id, {
      onDelete: 'set null',
    }),
    purchaseOrderReceiptId: uuid('purchase_order_receipt_id').references(
      () => purchaseOrderReceipt.id,
      { onDelete: 'set null' },
    ),
    /** The order it was packed into. Cleared when unpacked; a unit returned and restocked keeps its
     * last order here until it is sold again, so `status` decides, never this. */
    orderId: uuid('order_id').references(() => order.id, { onDelete: 'set null' }),
    orderLineId: uuid('order_line_id').references(() => orderLine.id, { onDelete: 'set null' }),
    /** The parcel it was packed in, so cancelling one parcel frees exactly its own units. */
    fulfillmentOrderId: uuid('fulfillment_order_id').references(() => fulfillmentOrder.id, {
      onDelete: 'set null',
    }),
    returnRequestId: uuid('return_request_id').references(() => returnRequest.id, {
      onDelete: 'set null',
    }),
    soldAt: timestamp('sold_at', { withTimezone: true }),
    /** The new unit sent instead of this one; null until that unit is packed. */
    replacedById: uuid('replaced_by_id').references((): AnyPgColumn => serialUnit.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('serial_unit_variant_key').on(t.storeId, t.variantId, t.serialKey),
    index('serial_unit_key').on(t.storeId, t.serialKey),
    index('serial_unit_status').on(t.storeId, t.status, t.variantId),
    index('serial_unit_order').on(t.orderId).where(sql`${t.orderId} is not null`),
    index('serial_unit_order_line').on(t.orderLineId).where(sql`${t.orderLineId} is not null`),
    index('serial_unit_return').on(t.returnRequestId).where(sql`${t.returnRequestId} is not null`),
    index('serial_unit_replaced_by').on(t.replacedById).where(sql`${t.replacedById} is not null`),
    check(
      'serial_unit_status_check',
      sql`${t.status} in ('in_stock', 'sold', 'returned', 'replaced', 'written_off')`,
    ),
  ],
)

const SERIAL_EVENT_KINDS = [
  'added',
  'received',
  'packed',
  'unpacked',
  'returned',
  'restocked',
  'replaced',
  'replacement_undone',
  'corrected',
  'written_off',
] as const

/** "Life of this unit" (0310): one row per thing that happened to it, added and never changed. */
export const serialEvent = pgTable(
  'serial_event',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    serialUnitId: uuid('serial_unit_id')
      .notNull()
      .references(() => serialUnit.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: SERIAL_EVENT_KINDS }).notNull(),
    orderId: uuid('order_id').references(() => order.id, { onDelete: 'set null' }),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrder.id, {
      onDelete: 'set null',
    }),
    returnRequestId: uuid('return_request_id').references(() => returnRequest.id, {
      onDelete: 'set null',
    }),
    /** The serial before a correction, or why a unit was removed. */
    note: text('note'),
    /** The staff member; null when the system did it. */
    author: text('author'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('serial_event_unit').on(t.serialUnitId, t.createdAt),
    index('serial_event_store').on(t.storeId),
    check(
      'serial_event_kind_check',
      sql`${t.kind} in ('added', 'received', 'packed', 'unpacked', 'returned', 'restocked', 'replaced', 'replacement_undone', 'corrected', 'written_off')`,
    ),
  ],
)

/**
 * One press of "Make numbers and print stickers" (0316): our own numbers for a product that has
 * the same barcode on every box. `request_id` makes a repeated call give the same numbers.
 */
export const serialBatch = pgTable(
  'serial_batch',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    requestId: uuid('request_id').notNull(),
    variantId: uuid('variant_id').references(() => variant.id, { onDelete: 'set null' }),
    /** Made while receiving this line: they become units when it is received. */
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLine.id, {
      onDelete: 'set null',
    }),
    prefix: text('prefix').notNull(),
    /** The count the last number of the batch carries; the next batch starts after it. */
    lastNumber: integer('last_number').notNull(),
    /** How it was last printed; the newest of the shop is what the dialog offers next. */
    stickerSize: text('sticker_size').notNull(),
    paper: text('paper').notNull(),
    author: text('author'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    printedAt: timestamp('printed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('serial_batch_request').on(t.storeId, t.requestId),
    index('serial_batch_prefix').on(t.storeId, t.prefix, t.lastNumber),
    index('serial_batch_variant').on(t.variantId).where(sql`${t.variantId} is not null`),
    index('serial_batch_line')
      .on(t.purchaseOrderLineId)
      .where(sql`${t.purchaseOrderLineId} is not null`),
  ],
)

/** Every number we ever made (0316). Never deleted, so a number is never given out twice. */
export const serialNumber = pgTable(
  'serial_number',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => serialBatch.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    serial: text('serial').notNull(),
    serialKey: text('serial_key').notNull(),
  },
  (t) => [
    uniqueIndex('serial_number_key').on(t.storeId, t.serialKey),
    index('serial_number_batch').on(t.batchId, t.position),
  ],
)
