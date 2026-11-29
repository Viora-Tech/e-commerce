import type { StoreTx } from '@commerce/db'
import { customer, customerNote } from '@commerce/db'
import { eq } from 'drizzle-orm'

/* A staff comment on a customer's Timeline (the customer page's comment box). */

type NoteInput = { storeId: string; customerId: string; body: string; author: string }

/**
 * Saves the comment in `customer_note` with who wrote it; null when the customer is not this
 * store's (RLS hides other stores' customers from the read; the foreign key on insert does not).
 */
export async function addCustomerNote(tx: StoreTx, input: NoteInput) {
  const [own] = await tx
    .select({ id: customer.id })
    .from(customer)
    .where(eq(customer.id, input.customerId))
  if (!own) return null
  const [row] = await tx.insert(customerNote).values(input).returning({
    id: customerNote.id,
    body: customerNote.body,
    author: customerNote.author,
    createdAt: customerNote.createdAt,
  })
  return row ?? null
}
