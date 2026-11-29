/** SOURCE OF TRUTH: the order note edit — WHAT: staff add, change or clear the order's note (the one the shopper can type at checkout) / WHY: one place that saves it and logs who changed it on the timeline */
import { order, orderNote } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { OrderNotFound } from './contact'

/** The longest note staff may save, the same as the checkout field allows. */
export const ORDER_NOTE_MAX = 1000

/**
 * Set the order's note from the order page's Notes card. Blank clears it. When it changed, a
 * timeline line says so with who did it ("Note updated", "Note removed"). Returns the saved
 * note and whether it changed.
 */
export async function updateOrderNote(
  ctx: StoreContext,
  input: { orderId: string; note: string; author: string },
): Promise<{ note: string | null; changed: boolean }> {
  const [o] = await ctx.tx
    .select({ note: order.customerNote, status: order.status })
    .from(order)
    .where(and(eq(order.storeId, ctx.storeId), eq(order.id, input.orderId)))
    .for('update')
  if (!o || o.status === 'draft') throw new OrderNotFound(input.orderId, ctx.storeId)
  const note = input.note.trim().slice(0, ORDER_NOTE_MAX) || null
  if (note === (o.note?.trim() || null)) return { note, changed: false }
  await ctx.tx
    .update(order)
    .set({ customerNote: note })
    .where(and(eq(order.storeId, ctx.storeId), eq(order.id, input.orderId)))
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: input.orderId,
    body: note ? 'Note updated' : 'Note removed',
    author: input.author,
  })
  return { note, changed: true }
}
