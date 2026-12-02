/** SOURCE OF TRUTH: courier re-charge procedures — WHAT: the Weight disputes list, one product's re-charged parcels, and the courier bill import (wallet export or bill sheet) / WHY: kept out of shipments.ts (500-line cap) and spread into `shipmentsRouter`, so the paths are `shipments.weightDisputes`, `shipments.productRecharges` and `shipments.importCourierBill` */
import {
  COURIER_BILL_MAX_BYTES,
  CourierBillUnreadable,
  importCourierBill,
  listWeightDisputes,
  permissions,
  productRecharges,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, PAGE_SIZE_MAX, SEARCH_MAX } from '../procedures'

const provider = z.string().trim().min(1).max(60)

/** Base64 of the file: 4 characters per 3 bytes. */
const MAX_BASE64 = Math.ceil(COURIER_BILL_MAX_BYTES / 3) * 4

export const courierChargeProcedures = {
  /** Shipments › Weight disputes: parcels billed above their booking or at a higher weight. */
  weightDisputes: can(permissions.ORDERS_READ)
    .input(
      z.object({
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(25),
        search: z.string().trim().max(SEARCH_MAX).optional(),
        provider: provider.optional(),
        billedFrom: z.iso.datetime().optional(),
      }),
    )
    .handler(({ context, input }) => listWeightDisputes(context.tx, input)),

  /** A product page's warning: its parcels re-charged in the last 60 days. */
  productRecharges: can(permissions.ORDERS_READ)
    .input(z.object({ productId: z.uuid() }))
    .handler(({ context, input }) => productRecharges(context.tx, input.productId)),

  /**
   * The courier's wallet export or bill sheet (.xlsx or .csv, base64), read on the server and
   * recorded on this store's shipments with `provider` by AWB. Returns what matched.
   */
  importCourierBill: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        provider,
        fileName: z.string().trim().max(200),
        dataBase64: z.string().min(1).max(MAX_BASE64),
      }),
    )
    .handler(async ({ context, input }) => {
      const bytes = new Uint8Array(Buffer.from(input.dataBase64, 'base64'))
      try {
        const r = await importCourierBill(context.tx, { provider: input.provider, bytes })
        // The AWBs that matched nothing: a few to show, the rest counted.
        return { ...r, unmatchedCount: r.unmatched.length, unmatched: r.unmatched.slice(0, 20) }
      } catch (err) {
        if (err instanceof CourierBillUnreadable) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),
}
