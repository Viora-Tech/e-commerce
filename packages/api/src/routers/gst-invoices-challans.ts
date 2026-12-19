/** SOURCE OF TRUTH: delivery challan procedures (`gstInvoices.challans.*`) — WHAT: what the "Make delivery challan" dialog starts with, making one, its PDF and cancelling it / WHY: goods sent free go without a GST invoice but with this paper (CGST rule 55); kept out of gst-invoices.ts (500-line cap) / WHERE: plugin-gst-invoices challan.ts holds the rules; the order's challans come with `gstInvoices.forOrder` */
import { permissions, replacementView } from '@commerce/core'
import { CHALLAN_REASON_MAX, defaultChallanReason } from '@commerce/invoices'
import {
  cancelChallan,
  challanPdf,
  challanPlan,
  makeChallan,
} from '@commerce/plugin-gst-invoices/server'
import { z } from 'zod'
import { can } from '../procedures'
import { asOrpc, type Ctx, renderDeps, requireInstalled } from './gst-invoices-context'

/** The same ceiling as a replacement's company credit: ₹1 crore. */
const VALUE_MAX_PAISE = 1_000_000_000

/** The old order's number, when this order is a replacement. */
async function replacedNumber(context: Ctx, orderId: string): Promise<number | null> {
  const ctx = { tx: context.tx, storeId: context.scope.storeId }
  const view = await replacementView(ctx, orderId, { withProfit: false })
  if (!view?.isReplacement) return null
  return view.orders.find((o) => o.id === view.link.replacesOrderId)?.number ?? null
}

export const challanProcedures = {
  /** What "Make delivery challan" starts with: the reason, the goods' usual value and warnings. */
  plan: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { exchange, ...plan } = await challanPlan(
          context.tx,
          context.scope.storeId,
          input.orderId,
        )
        const number = await replacedNumber(context, input.orderId)
        return { ...plan, reason: defaultChallanReason(number ? { number, exchange } : null) }
      } catch (err) {
        asOrpc(err)
      }
    }),

  /**
   * Make an order's delivery challan under the next DC number, or answer with the one it already
   * has. Changes no stock, payment, order status, invoice or GST return.
   */
  make: can(permissions.ORDERS_WRITE)
    .input(
      z.object({
        orderId: z.uuid(),
        reason: z.string().trim().min(3).max(CHALLAN_REASON_MAX),
        valuePaise: z.number().int().min(1).max(VALUE_MAX_PAISE),
      }),
    )
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { row, created } = await makeChallan(context.tx, context.scope.storeId, {
          ...input,
          by: context.session.user.email ?? null,
        })
        return { id: row.id, number: row.number, created }
      } catch (err) {
        asOrpc(err)
      }
    }),

  /** A delivery challan's PDF: its three copies, always under the number it was made with. */
  download: can(permissions.ORDERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const { name, bytes } = await challanPdf(renderDeps(context), input.id)
        return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/pdf' })
      } catch (err) {
        asOrpc(err)
      }
    }),

  /** Cancel a delivery challan. Its number stays used and is never given out again. */
  cancel: can(permissions.ORDERS_WRITE)
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireInstalled(context)
      try {
        const row = await cancelChallan(context.tx, input.id, context.session.user.email ?? null)
        return { id: row.id, number: row.number }
      } catch (err) {
        asOrpc(err)
      }
    }),
}
