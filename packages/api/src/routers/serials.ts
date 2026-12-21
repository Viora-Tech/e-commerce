/**
 * Stock › Serial numbers (docs/design/serial-numbers.md): every unit scanned in and where it is
 * now. Reading is inventory.read and changing is inventory.write; what is read off an order or a
 * return (packing, claims) is orders.read. Customer names always need orders.read. Scans taken
 * while receiving, packing, booking or taking a return back go with those calls instead
 * (`purchaseOrders.receive`, `orders.fulfil`, `orders.createShipment`, `returns.receive`...).
 */
import {
  addSerialsWithStock,
  checkClaimSerial,
  checkPackScan,
  correctSerial,
  exportSerials,
  findSerial,
  importSerials,
  listSerials,
  numbersForReceiving,
  type Permission,
  packingSerials,
  permissions,
  serialNumberPlan,
  serialTotals,
  serialUnitDetail,
  syncStockCollections,
  trackedVariants,
  unitsForReturn,
  writeOffSerials,
} from '@commerce/core'
import { SERIAL_NUMBERS_MAX, SERIAL_TABS } from '@commerce/core/serials'
import { STICKER_PAPERS, STICKER_SIZES } from '@commerce/invoices/stickers'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { BULK_MAX, can, heavy, PAGE_MAX, PAGE_SIZE_MAX, SEARCH_MAX } from '../procedures'
import { makeStoreNumbers, printStickerSheet } from '../services/serial-stickers.service'
import { addStoreSerials, serialRefusal } from '../services/serials.service'
import { friendly } from './inventory'
import {
  lineSerialsInput,
  SERIALS_PER_CALL,
  serialInput,
  serialListInput,
  serialsOf,
} from './serial-input'

/** Customer names only for members who may read orders. */
const viewerOf = ({ scope }: { scope: { can: (permission: Permission) => boolean } }) => ({
  customers: scope.can(permissions.ORDERS_READ),
})

const filters = z.object({
  tab: z.enum(SERIAL_TABS).optional(),
  /** A serial (any part), an order number, or a customer's name, email or phone. */
  search: z.string().trim().max(SEARCH_MAX).optional(),
  productId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  purchaseOrderId: z.uuid().optional(),
  sort: z.enum(['newest', 'oldest', 'serial', 'serial_desc']).optional(),
})

const packing = z.object({
  orderId: z.uuid(),
  /** Only this parcel's items, when the order ships in several. */
  fulfillmentOrderId: z.uuid().optional(),
  /** What the screen has scanned so far and not packed yet. */
  scanned: lineSerialsInput.optional(),
})

/** The sticker and the paper a shop prints on. */
const print = { size: z.enum(STICKER_SIZES), paper: z.enum(STICKER_PAPERS) }
const prefix = z.string().trim().max(40)
const count = z.number().int().min(1).max(SERIAL_NUMBERS_MAX)

const orderMissing = () => new ORPCError('NOT_FOUND', { message: 'Order not found.' })

export const serialsRouter = {
  /** A page of units, with a count on each tab for the same search and filters. */
  list: can(permissions.INVENTORY_READ)
    .input(
      filters.extend({
        page: z.number().int().min(1).max(PAGE_MAX).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
      }),
    )
    .handler(({ context, input }) => listSerials(serialsOf(context), input, viewerOf(context))),

  /** The four cards: in stock, with customers, replaced, missing serials. */
  totals: can(permissions.INVENTORY_READ).handler(({ context }) =>
    serialTotals(serialsOf(context)),
  ),

  /** Products that track serials with units on hand, scanned and missing; missing ones first. */
  listProducts: can(permissions.INVENTORY_READ)
    .input(
      z.object({
        search: z.string().trim().max(SEARCH_MAX).optional(),
        missingOnly: z.boolean().optional(),
      }),
    )
    .handler(({ context, input }) =>
      trackedVariants(serialsOf(context), { ...input, limit: BULK_MAX }),
    ),

  /** Units with exactly this serial: none, one, or more when two brands use the same one. */
  find: can(permissions.INVENTORY_READ)
    .input(z.object({ serial: serialInput }))
    .handler(({ context, input }) =>
      findSerial(serialsOf(context), input.serial, viewerOf(context)),
    ),

  /** One unit: customer, parcel, supplier, warranty and its whole life. */
  get: can(permissions.INVENTORY_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      serialUnitDetail(serialsOf(context), input.id, viewerOf(context)).catch(serialRefusal),
    ),

  /** Every unit of the filters, for a file. */
  exportRows: can(permissions.INVENTORY_READ)
    .use(heavy('export'))
    .input(filters)
    .handler(({ context, input }) => exportSerials(serialsOf(context), input, viewerOf(context))),

  /** Put units already on the shelf on record. Bad serials are left out alone, with why. */
  add: can(permissions.INVENTORY_WRITE)
    .input(
      z
        .object({
          variantId: z.uuid(),
          serials: serialListInput.optional(),
          /** A pasted list: one serial per line, or split by commas. */
          list: z.string().max(100_000).optional(),
          locationId: z.uuid().optional(),
        })
        .refine((v) => Boolean(v.serials?.length || v.list?.trim()), {
          message: 'Scan or type at least one serial number.',
        }),
    )
    .handler(({ context, input }) =>
      addStoreSerials(serialsOf(context), input, SERIALS_PER_CALL, context.session.user.email),
    ),

  /**
   * Put scanned units on record at one location (merchant app). With `newStock` the count there
   * goes up by the serials that were accepted; without it the count stays as it is. The same
   * request id again changes nothing and gives the first answer.
   */
  addWithStock: can(permissions.INVENTORY_WRITE)
    .input(
      z.object({
        requestId: z.uuid(),
        variantId: z.uuid(),
        locationId: z.uuid(),
        serials: serialListInput.min(1),
        newStock: z.boolean(),
      }),
    )
    .handler(({ context, input }) =>
      friendly(async () => {
        const ctx = serialsOf(context)
        const done = await addSerialsWithStock(ctx, input, context.session.user.email).catch(
          serialRefusal,
        )
        if (done.replayed) context.activity.skip()
        else context.activity.note({ resourceId: input.variantId })
        if (input.newStock && !done.replayed) await syncStockCollections(ctx.tx, ctx.storeId)
        return done
      }),
    ),

  /** "Import serials": rows of SKU and serial. */
  importRows: can(permissions.INVENTORY_WRITE)
    .use(heavy('bulk'))
    .input(
      z.object({
        rows: z
          .array(z.object({ sku: z.string().trim().max(100), serial: serialInput }))
          .min(1)
          .max(SERIALS_PER_CALL),
        locationId: z.uuid().optional(),
      }),
    )
    .handler(({ context, input }) =>
      importSerials(serialsOf(context), input, context.session.user.email).catch(serialRefusal),
    ),

  /**
   * "Make numbers and print stickers" before anything is made: the prefix to start with, the
   * numbers that would come next, and how this shop printed last time.
   */
  getNumberPlan: can(permissions.INVENTORY_READ)
    .input(z.object({ variantId: z.uuid(), prefix: prefix.optional(), count: count.default(1) }))
    .handler(({ context, input }) =>
      serialNumberPlan(serialsOf(context), input).catch(serialRefusal),
    ),

  /** Our own numbers waiting on each line of a purchase order until it is received. */
  getReceivingNumbers: can(permissions.INVENTORY_READ)
    .input(z.object({ purchaseOrderId: z.uuid() }))
    .handler(({ context, input }) =>
      numbersForReceiving(serialsOf(context), input.purchaseOrderId),
    ),

  /**
   * Make our own numbers for units with the same barcode on every box. Units in stock get them at
   * once; with a purchase order line they wait until it is received. The same request id again
   * gives the same numbers. Stock counts never change.
   */
  makeNumbers: can(permissions.INVENTORY_WRITE)
    .use(heavy('bulk'))
    .input(
      z.object({
        requestId: z.uuid(),
        variantId: z.uuid(),
        prefix,
        count,
        purchaseOrderLineId: z.uuid().optional(),
        ...print,
      }),
    )
    .handler(({ context, input }) =>
      makeStoreNumbers(serialsOf(context), input, context.session.user.email),
    ),

  /** The stickers of numbers we made, as a PDF. Printing again gives the same numbers. */
  printStickers: can(permissions.INVENTORY_WRITE)
    .use(heavy('export'))
    .input(
      z.object({
        variantId: z.uuid(),
        serials: z.array(serialInput).min(1).max(SERIAL_NUMBERS_MAX),
        ...print,
      }),
    )
    .handler(({ context, input }) => printStickerSheet(serialsOf(context), input)),

  /** Fix a serial typed wrong; the old one stays on the unit's life. */
  correct: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid(), serial: serialInput }))
    .handler(({ context, input }) =>
      correctSerial(serialsOf(context), input, context.session.user.email).catch(serialRefusal),
    ),

  /** Remove units that are lost or damaged. The stock count is changed in Inventory, not here. */
  writeOff: can(permissions.INVENTORY_WRITE)
    .input(
      z.object({
        ids: z.array(z.uuid()).min(1).max(BULK_MAX),
        reason: z.string().trim().max(200).optional(),
      }),
    )
    .handler(({ context, input }) =>
      writeOffSerials(serialsOf(context), input, context.session.user.email).catch(serialRefusal),
    ),

  /** Which items of an order take a serial and how many are still to scan. */
  getForOrder: can(permissions.ORDERS_READ)
    .input(packing)
    .handler(async ({ context, input }) => {
      const found = await packingSerials(serialsOf(context), input, viewerOf(context))
      if (!found) throw orderMissing()
      return found
    }),

  /** What one scan is while packing an order. Saves nothing. */
  checkPackScan: can(permissions.ORDERS_READ)
    .input(packing.extend({ serial: serialInput }))
    .handler(async ({ context, input }) => {
      const found = await checkPackScan(serialsOf(context), input, viewerOf(context)).catch(
        serialRefusal,
      )
      if (!found) throw orderMissing()
      return found
    }),

  /** The units a return could be about, and whether staff have to scan which one came back. */
  getForReturn: can(permissions.ORDERS_READ)
    .input(z.object({ returnId: z.uuid() }))
    .handler(({ context, input }) => unitsForReturn(serialsOf(context), input.returnId)),

  /** A claim's serial against the unit we sent. It informs staff and changes nothing. */
  checkClaim: can(permissions.ORDERS_READ)
    .input(
      z
        .object({
          /** Reads the claim's own serial, order and item. */
          returnId: z.uuid().optional(),
          /** For a claim not saved yet. */
          orderId: z.uuid().optional(),
          orderLineId: z.uuid().optional(),
          serial: serialInput.optional(),
        })
        .refine((v) => Boolean(v.returnId || v.orderId), { message: 'Choose the claim.' }),
    )
    .handler(async ({ context, input }) => {
      const found = await checkClaimSerial(serialsOf(context), input, viewerOf(context))
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'Claim not found.' })
      return found
    }),
}
