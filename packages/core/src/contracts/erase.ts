/** SOURCE OF TRUTH: eraseContractSigner
 * WHAT:  What a customer's erasure does to contracts they were sent (owner's decision, 20 Dec 2026).
 * WHY:   A signed contract is the store's proof: the text, the name and the signature stay, and the
 *        signer's email, internet address and device go. One not signed yet proves nothing, so its
 *        link stops, it is a draft again, and the messages they wrote on it go.
 * WHERE: `privacy/anonymise.ts`. Runs with contracts off too: the data is there either way.
 */
import { companyContract, companyContractEvent, companyContractSigner } from '@commerce/db'
import { and, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

export async function eraseContractSigner(
  ctx: StoreContext,
  who: { customerId: string; email: string | null },
  now = new Date(),
): Promise<{ contractsKept: number }> {
  const { tx } = ctx
  const theirs = who.email
    ? or(
        eq(companyContract.signerCustomerId, who.customerId),
        eq(sql`lower(${companyContract.sentToEmail})`, who.email.toLowerCase()),
      )
    : eq(companyContract.signerCustomerId, who.customerId)
  const kept = await tx
    .update(companyContract)
    .set({ sentToEmail: null, signedIp: null, signedUserAgent: null })
    .where(and(theirs, eq(companyContract.status, 'signed')))
    .returning({ id: companyContract.id })
  const open = await tx
    .update(companyContract)
    .set({
      status: 'draft',
      signerCustomerId: null,
      tokenHash: null,
      tokenExpiresAt: null,
      snapshot: null,
      snapshotSha256: null,
      sentToName: null,
      sentToEmail: null,
      sentAt: null,
      viewedAt: null,
      updatedAt: now,
    })
    .where(and(theirs, ne(companyContract.status, 'signed')))
    .returning({ id: companyContract.id })
  if (open.length > 0) {
    await tx
      .update(companyContractEvent)
      .set({ message: 'Erased' })
      .where(
        and(
          inArray(
            companyContractEvent.contractId,
            open.map((c) => c.id),
          ),
          isNotNull(companyContractEvent.message),
        ),
      )
  }
  await tx.delete(companyContractSigner).where(eq(companyContractSigner.customerId, who.customerId))
  return { contractsKept: kept.length }
}
