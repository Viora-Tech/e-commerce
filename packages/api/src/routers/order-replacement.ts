/** "Mark as replacement" on the order page: link an order to the faulty one it replaces, with one profit for both (owner, 15 Dec 2026). Works for imported orders too. Mounted on `orders`. */
import {
  CommerceError,
  MarkReplacementSchema,
  markReplacement,
  permissions,
  ReplacementDetailsSchema,
  removeReplacement,
  replacementCandidates,
  replacementView,
  updateReplacement,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { replacementGst } from '../services/replacement-gst.service'

/** A core refusal (already linked, placed later) in the words the admin shows. */
function refused(err: unknown): never {
  if (err instanceof CommerceError) throw new ORPCError('BAD_REQUEST', { message: err.message })
  throw err
}

type Ctx = {
  scope: { storeId: string }
  tx: Parameters<typeof replacementGst>[0]
  session: { user: { name?: string | null; email: string } }
}
const storeOf = (c: Ctx) => ({ storeId: c.scope.storeId, tx: c.tx })
const staffOf = (c: Ctx) => c.session.user.name?.trim() || c.session.user.email

export const orderReplacementRoutes = {
  /** The order's replacement card: the linked orders, their one profit and the GST facts; null when not linked. */
  replacement: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      const view = await replacementView(storeOf(context), input.orderId, {
        withProfit: context.scope.can(permissions.ANALYTICS_READ),
      })
      if (!view) return null
      return {
        ...view,
        gst: await replacementGst(context.tx, context.scope.storeId, view.link),
      }
    }),

  /** Orders this one could replace: the same customer's first, or any by number. */
  replacementCandidates: can(permissions.ORDERS_READ)
    .input(z.object({ orderId: z.uuid(), query: z.string().trim().max(20).optional() }))
    .handler(({ context, input }) => replacementCandidates(storeOf(context), input)),

  /** Link an order to the old one it replaces, so the two count as one sale. GST is not changed. */
  markReplacement: can(permissions.ORDERS_WRITE)
    .input(MarkReplacementSchema)
    .handler(async ({ context, input }) => {
      const done = await markReplacement(storeOf(context), input, staffOf(context)).catch(refused)
      context.activity.note({
        resourceId: input.orderId,
        label: `#${done.number} replaces #${done.replacesNumber}`,
      })
      return done
    }),

  /** Change the company's credit, the reason or whether the faulty item is back. */
  updateReplacement: can(permissions.ORDERS_WRITE)
    .input(ReplacementDetailsSchema)
    .handler(async ({ context, input }) => {
      const done = await updateReplacement(storeOf(context), input, staffOf(context)).catch(refused)
      context.activity.note({
        resourceId: input.orderId,
        label: `#${done.number} replaces #${done.replacesNumber}`,
      })
      return done
    }),

  /** Remove the link: both orders count on their own again. */
  removeReplacement: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid() }))
    .handler(async ({ context, input }) => {
      const done = await removeReplacement(storeOf(context), input.orderId, staffOf(context)).catch(
        refused,
      )
      context.activity.note({
        resourceId: input.orderId,
        label: `#${done.number} and #${done.replacesNumber}`,
      })
      return done
    }),
}
