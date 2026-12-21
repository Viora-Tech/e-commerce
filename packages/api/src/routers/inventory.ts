import { settingsSecret } from '@commerce/config'
import {
  adjustStock,
  applyCostToSoldLines,
  BulkStockEditSchema,
  bulkAdjustStock,
  cancelPurchaseOrder,
  closePurchaseOrder,
  createLocation,
  deletePurchaseOrder,
  deleteTransfer,
  duplicatePurchaseOrder,
  EmailPurchaseOrderSchema,
  emailPurchaseOrder,
  InventoryError,
  LocationInputSchema,
  LocationUpdateSchema,
  listLocations,
  loadPurchaseOrderSheet,
  MAX_LINE_WEIGHT_GRAMS,
  markOrdered,
  PURCHASE_ORDER_STATUSES,
  PurchaseOrderInputSchema,
  permissions,
  poFilename,
  ReceiptSchema,
  receivePurchaseOrder,
  receiveTransfer,
  reopenPurchaseOrder,
  ScannedCodeError,
  SerialError,
  STOCK_FILTERS,
  StockEditSchema,
  savePurchaseOrder,
  saveScannedCode,
  saveTransfer,
  setPurchaseLineWeight,
  setStock,
  shipTransfer,
  soldLinesForPurchaseOrder,
  storeNotificationChannels,
  syncStockCollections,
  TransferInputSchema,
  updateLocation,
  updatePastOrderCosts,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { renderPurchaseOrderToBuffer } from '@commerce/invoices/render'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, heavy, inputField, PAGE_SIZE_MAX, SEARCH_MAX } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import {
  inventoryFacets,
  inventoryHistory,
  inventoryStats,
  listInventory,
  STOCK_CHANGED_FILTERS,
  searchVariants,
} from '../services/inventory.service'
import { previewCosts } from '../services/landed-cost.service'
import {
  getPurchaseOrder,
  listPurchaseOrders,
  purchaseOrderCounts,
} from '../services/purchase-order.service'
import { findVariantsByCode } from '../services/stock-lookup.service'
import { getTransfer, listTransfers } from '../services/transfer.service'

/** Stock rules the merchant broke (negative stock, wrong status) come back as 400s. */
export async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof InventoryError || err instanceof SerialError) {
      const details = err instanceof ScannedCodeError ? err.details : {}
      throw new ORPCError('BAD_REQUEST', {
        message: err.message,
        data: { code: err.code, ...details },
      })
    }
    throw err
  }
}

const listInput = z.object({
  locationId: z.uuid(),
  search: z.string().trim().max(SEARCH_MAX).optional(),
  stock: z.enum(['all', ...STOCK_FILTERS]).optional(),
  vendor: z.string().max(200).optional(),
  productType: z.string().max(200).optional(),
  /** Any of these (the admin's multi-pick filters); the single fields above still work. */
  vendors: z.array(z.string().max(200)).max(50).optional(),
  productTypes: z.array(z.string().max(200)).max(50).optional(),
  tags: z.array(z.string().max(50)).max(50).optional(),
  collectionIds: z.array(z.uuid()).max(50).optional(),
  productStatus: z
    .array(z.enum(['active', 'draft']))
    .max(2)
    .optional(),
  changed: z.enum(STOCK_CHANGED_FILTERS).optional(),
  group: z.enum(['variant', 'product']).optional(),
  sort: z.enum(['product', 'available_asc', 'available_desc']).optional(),
  page: z.number().int().min(1).default(1),
  perPage: z.number().int().min(1).max(250).default(25),
})

async function applyEdit(
  tx: StoreTx,
  storeId: string,
  edit: { variantId: string; locationId: string; mode: 'adjust' | 'set'; value: number } & {
    reason: z.infer<typeof StockEditSchema>['reason']
    note?: string | undefined
  },
) {
  const common = {
    storeId,
    variantId: edit.variantId,
    locationId: edit.locationId,
    reason: edit.reason,
    note: edit.note,
  }
  return edit.mode === 'set'
    ? setStock(tx, { ...common, onHand: edit.value })
    : adjustStock(tx, { ...common, delta: edit.value })
}

export const inventoryRouter = {
  locations: can(permissions.INVENTORY_READ).handler(({ context }) =>
    listLocations(context.tx, context.scope.storeId),
  ),

  createLocation: can(permissions.INVENTORY_WRITE)
    .input(LocationInputSchema)
    .handler(({ context, input }) => createLocation(context.tx, context.scope.storeId, input)),

  /** Name, address and phone of an existing location; "Bills under" follows a new state. */
  updateLocation: can(permissions.INVENTORY_WRITE)
    .input(LocationUpdateSchema)
    .handler(({ context, input }) =>
      friendly(() => updateLocation(context.tx, context.scope.storeId, input)),
    ),

  stats: can(permissions.INVENTORY_READ)
    .input(z.object({ locationId: z.uuid() }))
    .handler(({ context, input }) => inventoryStats(context.tx, input.locationId)),

  facets: can(permissions.INVENTORY_READ).handler(({ context }) => inventoryFacets(context.tx)),

  list: can(permissions.INVENTORY_READ)
    .input(listInput)
    .handler(({ context, input }) => listInventory(context.tx, input)),

  /** Every matching row, for CSV export. Capped so one request stays small. */
  exportRows: can(permissions.INVENTORY_READ)
    .use(heavy('export'))
    .input(listInput.omit({ page: true, perPage: true }))
    .handler(async ({ context, input }) => {
      // Always by SKU: the cap stays 5000 lines, and SKU order already keeps a product together.
      const { rows } = await listInventory(context.tx, {
        ...input,
        group: 'variant',
        page: 1,
        perPage: 5000,
      })
      return rows
    }),

  history: can(permissions.INVENTORY_READ)
    .input(z.object({ variantId: z.uuid(), locationId: z.uuid().optional() }))
    .handler(({ context, input }) =>
      inventoryHistory(context.tx, input.variantId, input.locationId),
    ),

  /** One inline edit: returns the new on-hand count. */
  edit: can(permissions.INVENTORY_WRITE)
    .input(StockEditSchema)
    .handler(({ context, input }) =>
      friendly(async () => {
        const out = await applyEdit(context.tx, context.scope.storeId, input)
        await syncStockCollections(context.tx, context.scope.storeId)
        return out
      }),
    ),

  /** Same edit across selected rows; all or nothing. */
  bulkEdit: can(permissions.INVENTORY_WRITE)
    .use(heavy('bulk'))
    .input(BulkStockEditSchema)
    .handler(({ context, input }) =>
      friendly(async () => {
        const { variantIds, ...edit } = input
        if (edit.mode === 'adjust') {
          const updated = await bulkAdjustStock(context.tx, {
            storeId: context.scope.storeId,
            locationId: edit.locationId,
            variantIds,
            delta: edit.value,
            reason: edit.reason,
            note: edit.note,
          })
          await syncStockCollections(context.tx, context.scope.storeId)
          return { updated }
        }
        for (const variantId of variantIds) {
          await applyEdit(context.tx, context.scope.storeId, { ...edit, variantId })
        }
        await syncStockCollections(context.tx, context.scope.storeId)
        return { updated: variantIds.length }
      }),
    ),

  searchVariants: can(permissions.PRODUCTS_READ)
    .input(
      z.object({
        search: z.string().trim().max(SEARCH_MAX).optional(),
        locationId: z.uuid().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
    )
    .handler(({ context, input }) => searchVariants(context.tx, input)),

  /** Find by barcode or SKU (merchant app, Add stock): variants whose code is exactly this one. */
  findByCode: can(permissions.INVENTORY_READ)
    .input(z.object({ code: z.string().trim().min(1).max(100) }))
    .handler(({ context, input }) => findVariantsByCode(context.tx, input.code)),

  /**
   * Put a scanned code on a variant as its barcode (merchant app, scan a new code), and with `add`
   * add units on hand in the same step. The same request id again changes nothing and gives the
   * first answer.
   */
  saveScannedCode: can(permissions.PRODUCTS_WRITE, (input) =>
    inputField(input, 'add') ? [permissions.INVENTORY_WRITE] : [],
  )
    .input(
      z.object({
        requestId: z.uuid(),
        variantId: z.uuid(),
        code: z.string().trim().min(1).max(100),
        /** The barcode the caller saw on the variant: refused when it is another one by now. */
        expectedBarcode: z.string().max(255).nullable(),
        add: z
          .object({ locationId: z.uuid(), units: z.number().int().min(1).max(9999) })
          .optional(),
      }),
    )
    .handler(({ context, input }) =>
      friendly(async () => {
        const { tx, scope, activity } = context
        const saved = await saveScannedCode({ tx, storeId: scope.storeId }, input)
        if (saved.replayed) activity.skip()
        else activity.note({ resourceId: input.variantId, label: saved.barcode })
        if (input.add && !saved.replayed) await syncStockCollections(tx, scope.storeId)
        return saved
      }),
    ),
}

export const purchaseOrdersRouter = {
  counts: can(permissions.INVENTORY_READ).handler(({ context }) => purchaseOrderCounts(context.tx)),

  list: can(permissions.INVENTORY_READ)
    .input(
      z.object({
        status: z.enum(['all', ...PURCHASE_ORDER_STATUSES]).optional(),
        search: z.string().trim().max(SEARCH_MAX).optional(),
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        /** The admin's filter panel; each combines with the tab (`status`) and search. */
        statuses: z
          .array(z.enum(PURCHASE_ORDER_STATUSES))
          .max(PURCHASE_ORDER_STATUSES.length)
          .optional(),
        supplierIds: z.array(z.uuid()).max(50).optional(),
        locationIds: z.array(z.uuid()).max(50).optional(),
        expectedFrom: z.iso.datetime().optional(),
        expectedTo: z.iso.datetime().optional(),
        createdFrom: z.iso.datetime().optional(),
        createdTo: z.iso.datetime().optional(),
      }),
    )
    .handler(({ context, input }) => listPurchaseOrders(context.tx, input)),

  get: can(permissions.INVENTORY_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      const po = await getPurchaseOrder(context.tx, input.id)
      if (!po) throw new ORPCError('NOT_FOUND', { message: 'This purchase order was not found' })
      return po
    }),

  save: can(permissions.INVENTORY_WRITE)
    .input(PurchaseOrderInputSchema)
    .handler(({ context, input }) =>
      friendly(() => savePurchaseOrder(context.tx, context.scope.storeId, input)),
    ),

  markOrdered: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => markOrdered(context.tx, context.scope.storeId, input.id)),
    ),

  receive: can(permissions.INVENTORY_WRITE)
    .input(ReceiptSchema)
    .handler(({ context, input }) =>
      friendly(() =>
        receivePurchaseOrder(
          context.tx,
          context.scope.storeId,
          input,
          context.scope.userId,
          context.session.user.email,
        ),
      ),
    ),

  close: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => closePurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /** "Duplicate" (#1060): a new draft with the order's supplier, destination and lines. */
  duplicate: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => duplicatePurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /** A product's weight from the packing list, set on its line (#1054). Saves onto the product. */
  setLineWeight: can(permissions.INVENTORY_WRITE)
    .input(
      z.object({
        id: z.uuid(),
        variantId: z.uuid(),
        weightGrams: z.number().int().min(0).max(MAX_LINE_WEIGHT_GRAMS).nullable(),
      }),
    )
    .handler(({ context, input }) =>
      friendly(() =>
        setPurchaseLineWeight(
          context.tx,
          context.scope.storeId,
          input.id,
          input.variantId,
          input.weightGrams,
        ),
      ),
    ),

  /** Call off a draft or an order nothing has arrived on. */
  cancel: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => cancelPurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /**
   * "Also update the cost on orders already sold": after a save, receipt, charge or document
   * on this order (or shipment), sold lines with no cost or an estimated one take the landed
   * cost. Never touches stock. Returns how many order lines changed.
   */
  updatePastOrderCosts: can(permissions.INVENTORY_WRITE)
    .input(
      z.union([z.object({ purchaseOrderId: z.uuid() }), z.object({ inboundShipmentId: z.uuid() })]),
    )
    .handler(async ({ context, input }) => ({
      lines: await friendly(() => updatePastOrderCosts(context.tx, context.scope.storeId, input)),
    })),

  /** "Use this cost on sold orders": sold order lines of this order's products, their cost now and where it came from. No writes. */
  soldLines: can(permissions.INVENTORY_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => soldLinesForPurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /** Give the chosen sold order lines this order's landed unit cost, linked to it so later cost changes follow. Returns how many lines changed. */
  applyCostToSoldLines: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid(), lineIds: z.array(z.uuid()).min(1).max(500) }))
    .handler(async ({ context, input }) => ({
      lines: await friendly(() =>
        applyCostToSoldLines(context.tx, context.scope.storeId, {
          purchaseOrderId: input.id,
          lineIds: input.lineIds,
        }),
      ),
    })),

  /** Undo a close or a cancel. */
  reopen: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => reopenPurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /** Charges, their splits and each line's landed cost for this order and its shipment. No writes. */
  costs: can(permissions.INVENTORY_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() =>
        previewCosts(context.tx, context.scope.storeId, { purchaseOrderId: input.id }),
      ),
    ),

  delete: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => deletePurchaseOrder(context.tx, context.scope.storeId, input.id)),
    ),

  /** The purchase order as a PDF for the supplier: print it or save it. */
  pdf: can(permissions.INVENTORY_READ)
    .use(heavy('bulk'))
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(async () => {
        const sheet = await loadPurchaseOrderSheet(context.tx, context.scope.storeId, input.id)
        const bytes = await renderPurchaseOrderToBuffer(sheet)
        return new File([bytes as Uint8Array<ArrayBuffer>], poFilename(sheet.number), {
          type: 'application/pdf',
        })
      }),
    ),

  /** Email the PDF to the supplier through the store's sender email; optionally mark a draft ordered. */
  email: can(permissions.INVENTORY_WRITE)
    .use(heavy('bulk'))
    .input(EmailPurchaseOrderSchema)
    .handler(({ context, input }) =>
      friendly(async () => {
        const { storeId } = context.scope
        const { notifications } = await storeRegistries(context.tx, storeId)
        const channels = await storeNotificationChannels(context.tx, storeId, {
          registry: notifications,
          settingsSecret: settingsSecret(),
        })
        return emailPurchaseOrder(context.tx, storeId, input, {
          channels,
          renderPdf: renderPurchaseOrderToBuffer,
        })
      }),
    ),
}

export const transfersRouter = {
  list: can(permissions.INVENTORY_READ)
    .input(
      z.object({
        status: z.enum(['all', 'draft', 'in_transit', 'received']).optional(),
        search: z.string().trim().max(SEARCH_MAX).optional(),
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        /** The admin's filter panel; each combines with the tab (`status`) and search. */
        statuses: z
          .array(z.enum(['draft', 'in_transit', 'received']))
          .max(3)
          .optional(),
        fromLocationIds: z.array(z.uuid()).max(50).optional(),
        toLocationIds: z.array(z.uuid()).max(50).optional(),
        createdFrom: z.iso.datetime().optional(),
        createdTo: z.iso.datetime().optional(),
        receivedFrom: z.iso.datetime().optional(),
        receivedTo: z.iso.datetime().optional(),
      }),
    )
    .handler(({ context, input }) => listTransfers(context.tx, input)),

  get: can(permissions.INVENTORY_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => getTransfer(context.tx, input.id)),

  save: can(permissions.INVENTORY_WRITE)
    .input(TransferInputSchema)
    .handler(({ context, input }) =>
      friendly(() => saveTransfer(context.tx, context.scope.storeId, input)),
    ),

  ship: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => shipTransfer(context.tx, context.scope.storeId, input.id)),
    ),

  receive: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => receiveTransfer(context.tx, context.scope.storeId, input.id)),
    ),

  delete: can(permissions.INVENTORY_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      friendly(() => deleteTransfer(context.tx, context.scope.storeId, input.id)),
    ),
}
