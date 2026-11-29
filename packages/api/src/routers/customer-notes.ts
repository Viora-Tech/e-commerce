/** Customer page › Timeline › the staff comment box. Mounted on `customers`. */
import { permissions } from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { addCustomerNote } from '../services/customer-note.service'

export const customerNoteRoutes = {
  /**
   * A staff comment on the customer's Timeline, kept in `customer_note` with who wrote it (the
   * same rows an opened WhatsApp chat or a sent email leave there).
   */
  addNote: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ customerId: z.uuid(), body: z.string().trim().min(1).max(2000) }))
    .handler(async ({ context, input }) => {
      const row = await addCustomerNote(context.tx, {
        storeId: context.scope.storeId,
        customerId: input.customerId,
        body: input.body,
        author: context.session.user.email,
      })
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'Customer not found' })
      return row
    }),
}
