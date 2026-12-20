/** SOURCE OF TRUTH: joining an affiliate the merchant added by hand to their store account — WHAT: the link made when someone proves the affiliate's email, and whether an email still waits for that / WHY: the merchant only typed an email, so nobody gets the dashboard (and the payout details form) by claiming it; the caller must have just checked a code, a sign-in link or a provider's verified email */
import type { StoreTx } from '@commerce/db'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { affiliate } from './schema'

/** Affiliates of the store with this email and no customer account yet. */
const unlinked = (storeId: string, email: string) =>
  and(
    eq(affiliate.storeId, storeId),
    isNull(affiliate.customerId),
    sql`lower(${affiliate.email}) = ${email}`,
  )

/**
 * Links the affiliate the merchant added with `provenEmail` to `customerId`. Call it only where
 * the email was just proven; `customer.email` proves nothing (staff and checkout type it too). A
 * customer who is an affiliate already, or an affiliate with a customer, is left as it is. An
 * email added twice links the approved record first, then the oldest. True when it linked one.
 */
export async function linkProvenAffiliate(
  tx: StoreTx,
  storeId: string,
  customerId: string,
  provenEmail: string,
): Promise<boolean> {
  const email = provenEmail.trim().toLowerCase()
  if (!email) return false
  const [found] = await tx
    .select({ id: affiliate.id })
    .from(affiliate)
    .where(unlinked(storeId, email))
    .orderBy(sql`${affiliate.status} <> 'approved'`, asc(affiliate.createdAt))
    .limit(1)
  if (!found) return false
  const linked = await tx
    .update(affiliate)
    .set({ customerId, updatedAt: new Date() })
    .where(
      and(
        eq(affiliate.id, found.id),
        isNull(affiliate.customerId),
        sql`not exists (select 1 from affiliate mine where mine.store_id = ${storeId} and mine.customer_id = ${customerId})`,
      ),
    )
    .returning({ id: affiliate.id })
  return linked.length > 0
}

/** Whether an affiliate the merchant added still waits for the owner of this email to prove it. */
export async function affiliateAwaitingEmail(
  tx: StoreTx,
  storeId: string,
  email: string | null,
): Promise<boolean> {
  const wanted = email?.trim().toLowerCase()
  if (!wanted) return false
  const [row] = await tx
    .select({ id: affiliate.id })
    .from(affiliate)
    .where(unlinked(storeId, wanted))
    .limit(1)
  return Boolean(row)
}
