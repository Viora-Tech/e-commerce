/** Who an order is for: the contact edit, "Change customer", who else has an email, and the order note. Mounted on `orders`. */
import { settingsSecret } from '@commerce/config'
import {
  emailOwnerForOrder,
  InvalidOrderContact,
  type MoveOrderResult,
  moveOrderToCustomer,
  ORDER_NOTE_MAX,
  OrderNotFound,
  permissions,
  updateOrderContact,
  updateOrderNote,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, inputField } from '../procedures'
import { importedSource } from '../services/order.service'

const AddressSchema = z.object({
  line1: z.string().trim().max(200),
  line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(80),
  stateCode: z.string().trim().max(2),
  pincode: z.string().trim().max(6),
})

/** A refused move in the words the admin shows. */
function moveRefused(result: Extract<MoveOrderResult, { ok: false }>): never {
  if (result.reason === 'order_not_found') {
    throw new ORPCError('NOT_FOUND', { message: 'Order not found' })
  }
  if (result.reason === 'customer_not_found') {
    throw new ORPCError('NOT_FOUND', { message: 'Customer not found' })
  }
  throw new ORPCError('BAD_REQUEST', {
    message:
      "This order used the current customer's store credit, so it stays with them. Merge the two customers instead.",
  })
}

export const orderContactRoutes = {
  /**
   * "Edit" on the order page's customer card: this order's contact and shipping address,
   * optionally copied to the customer's saved address, and optionally moved to the customer who
   * has the new email. Logged on the timeline; nothing is sent to the shopper. Imported orders
   * take it too (their lines and money stay read-only), except a GSTIN or company name change.
   */
  // Rewriting the customer's saved address, or moving the order to another customer, is a
  // customer edit too.
  updateContact: can(permissions.ORDERS_WRITE, (input) =>
    inputField(input, 'alsoUpdateCustomer') === true ||
    inputField(input, 'moveToEmailOwner') === true
      ? [permissions.CUSTOMERS_WRITE]
      : [],
  )
    .input(
      z.object({
        orderId: z.uuid(),
        name: z.string().trim().max(120),
        email: z.email().max(200).nullable(),
        phone: z.string().trim().max(30).nullable(),
        address: AddressSchema.nullable(),
        alsoUpdateCustomer: z.boolean().default(false),
        /**
         * The new email belongs to another existing customer: also move this order to them
         * (`orders.changeCustomer`). Off unless staff tick it; customers are never merged.
         */
        moveToEmailOwner: z.boolean().default(false),
        /** Left out keeps the order's billing; `address` null bills the shipping address. */
        billing: z
          .object({
            address: AddressSchema.extend({ name: z.string().trim().max(120) }).nullable(),
            businessName: z.string().trim().max(200).nullable(),
            gstin: z.string().trim().max(20).nullable(),
          })
          .optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const ctx = { storeId: context.scope.storeId, tx: context.tx }
      const author = context.session.user.email
      const { moveToEmailOwner, ...contact } = input
      const imported = await importedSource(context.tx, { orderId: input.orderId })
      try {
        const result = await updateOrderContact(ctx, {
          ...contact,
          author,
          lockTax: imported !== null,
        })
        if (!moveToEmailOwner || !input.email) return { ...result, movedToCustomerId: null }
        const owner = await emailOwnerForOrder(ctx, { orderId: input.orderId, email: input.email })
        if (!owner) return { ...result, movedToCustomerId: null }
        const moved = await moveOrderToCustomer(ctx, {
          orderId: input.orderId,
          customerId: owner.id,
          author,
        })
        if (!moved.ok) moveRefused(moved)
        return { ...result, changed: true, movedToCustomerId: owner.id }
      } catch (err) {
        if (err instanceof OrderNotFound) {
          throw new ORPCError('NOT_FOUND', { message: 'Order not found' })
        }
        if (err instanceof InvalidOrderContact) {
          throw new ORPCError('BAD_REQUEST', { message: err.message, data: { errors: err.errors } })
        }
        throw err
      }
    }),

  /**
   * The other existing customer who has this email, for the contact edit's "This email belongs
   * to … also move this order to them?"; null when nobody else has it.
   */
  findEmailOwner: can(permissions.ORDERS_READ, () => [permissions.CUSTOMERS_READ])
    .input(z.object({ orderId: z.uuid(), email: z.string().trim().max(200) }))
    .handler(({ context, input }) =>
      emailOwnerForOrder({ storeId: context.scope.storeId, tx: context.tx }, input),
    ),

  /**
   * "Change customer" on the order page: the order moves to another existing customer, with a
   * line on its timeline and on both customers'. With `copyContact` it also takes their email,
   * phone and default shipping address (only email and phone once anything is packed);
   * without, it keeps its own.
   */
  changeCustomer: can(permissions.ORDERS_WRITE, () => [permissions.CUSTOMERS_WRITE])
    .input(
      z.object({
        orderId: z.uuid(),
        customerId: z.uuid(),
        copyContact: z.boolean().default(false),
      }),
    )
    .handler(async ({ context, input }) => {
      const { copyContact, ...move } = input
      const imported = copyContact
        ? await importedSource(context.tx, { orderId: input.orderId })
        : null
      try {
        const result = await moveOrderToCustomer(
          { storeId: context.scope.storeId, tx: context.tx },
          {
            ...move,
            author: context.session.user.email,
            copyContact: copyContact
              ? { secret: settingsSecret(), lockTax: imported !== null }
              : undefined,
          },
        )
        if (!result.ok) moveRefused(result)
        return {
          changed: result.changed,
          fromCustomerId: result.fromCustomerId,
          copied: result.copied,
        }
      } catch (err) {
        if (err instanceof InvalidOrderContact) {
          throw new ORPCError('BAD_REQUEST', { message: err.message, data: { errors: err.errors } })
        }
        throw err
      }
    }),

  /**
   * The pencil on the order page's Notes card: add, change or clear the order's note. Logged on
   * the timeline with who changed it; nothing is sent to the shopper.
   */
  updateNote: can(permissions.ORDERS_WRITE)
    .input(z.object({ orderId: z.uuid(), note: z.string().max(ORDER_NOTE_MAX) }))
    .handler(async ({ context, input }) => {
      try {
        return await updateOrderNote(
          { storeId: context.scope.storeId, tx: context.tx },
          { ...input, author: context.session.user.email },
        )
      } catch (err) {
        if (err instanceof OrderNotFound) {
          throw new ORPCError('NOT_FOUND', { message: 'Order not found' })
        }
        throw err
      }
    }),
}
