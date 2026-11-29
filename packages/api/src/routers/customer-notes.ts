/** Customer page › Timeline › the staff comment box. Mounted on `customers`. */
import { permissions } from '@commerce/core'
import { customer, customerNote } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { can } from '../procedures'

export const customerNoteRoutes = {
  /**
   * A staff comment on the customer's Timeline, kept in `customer_note` with who wrote it (the
   * same rows an opened WhatsApp chat or a sent email leave there).
   */
  addNote: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ customerId: z.uuid(), body: z.string().trim().min(1).max(2000) }))
    .handler(async ({ context, input }) => {
      const { tx } = context
      // RLS hides other stores' customers from this read; the foreign key on insert does not.
      const [own] = await tx
        .select({ id: customer.id })
        .from(customer)
        .where(eq(customer.id, input.customerId))
      if (!own) throw new ORPCError('NOT_FOUND', { message: 'Customer not found' })
      const [row] = await tx
        .insert(customerNote)
        .values({
          storeId: context.scope.storeId,
          customerId: input.customerId,
          body: input.body,
          author: context.session.user.email,
        })
        .returning({
          id: customerNote.id,
          body: customerNote.body,
          author: customerNote.author,
          createdAt: customerNote.createdAt,
        })
      return row ?? null
    }),
}
