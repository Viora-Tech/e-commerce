/** SOURCE OF TRUTH: company contracts, the merchant's side — saveContract, sendContract, cancelContract, deleteContract, getContract, companyContracts, setContractSigner
 * WHAT:  Writes a contract as a draft, sends it (freezes the copy and makes a new private link),
 *        sends it again, takes the link back, deletes an unsigned one, and reads them for a company.
 * WHY:   draft → sent → viewed → signed is the only way forward; a sent contract changes only by
 *        cancelling its link first, a signed one never (the database refuses it too, 0313).
 *        Every change locks the row, so a signature and a cancel cannot both win.
 */
import { randomBytes } from 'node:crypto'
import {
  company,
  companyContract,
  companyContractEvent,
  companyContractSigner,
  customer,
  order,
} from '@commerce/db'
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { storeToday } from '../gift-cards/service'
import { orderRef } from '../order/draft-ref'
import {
  type ContractDraft,
  type ContractDraftInput,
  ContractDraftSchema,
  type ContractSnapshot,
  type Signature,
} from './client'
import { ContractError } from './errors'
import { requireContracts } from './settings'
import { buildContractSnapshot, contractHash, contractSigner, contractTokenHash } from './snapshot'

const DAY_MS = 24 * 60 * 60 * 1000

export type ContractRow = typeof companyContract.$inferSelect

/** The contract, locked until the transaction ends. */
async function lockedContract(ctx: StoreContext, id: string): Promise<ContractRow> {
  await requireContracts(ctx)
  const [row] = await ctx.tx
    .select()
    .from(companyContract)
    .where(eq(companyContract.id, id))
    .for('update')
  if (!row) throw new ContractError('CONTRACT_NOT_FOUND', 'Contract not found', ctx.storeId)
  return row
}

const signedRefusal = (ctx: StoreContext) =>
  new ContractError(
    'CONTRACT_SIGNED',
    'This contract is signed, so it can no longer be changed or deleted',
    ctx.storeId,
  )

export const addContractEvent = (
  ctx: StoreContext,
  contractId: string,
  event: Pick<typeof companyContractEvent.$inferInsert, 'kind' | 'message' | 'actor' | 'createdAt'>,
) => ctx.tx.insert(companyContractEvent).values({ storeId: ctx.storeId, contractId, ...event })

const draftOf = (row: ContractRow): ContractDraft =>
  ContractDraftSchema.parse({ ...row, paymentTerms: row.paymentTerms })

/** Saves a new draft, or changes one that has not been sent. */
export async function saveContract(
  ctx: StoreContext,
  input: ContractDraftInput & { id?: string | undefined },
  actor: string | null,
): Promise<{ id: string }> {
  await requireContracts(ctx)
  const { id, ...rest } = input
  const draft = ContractDraftSchema.parse(rest)
  if (
    draft.signerCustomerId &&
    !(await contractSigner(ctx, draft.companyId, draft.signerCustomerId))
  )
    throw new ContractError(
      'CONTRACT_INVALID',
      'The person who signs must be a contact of this company',
      ctx.storeId,
    )
  // Checks the company, price list and draft order, with the same words Send would use.
  await buildContractSnapshot(ctx, draft)
  if (!id) {
    const [made] = await ctx.tx
      .insert(companyContract)
      .values({ ...draft, storeId: ctx.storeId, createdBy: actor })
      .returning({ id: companyContract.id })
    if (!made) throw new ContractError('CONTRACT_NOT_FOUND', 'Contract not saved', ctx.storeId)
    return made
  }
  const row = await lockedContract(ctx, id)
  if (row.status === 'signed') throw signedRefusal(ctx)
  if (row.status !== 'draft') {
    throw new ContractError(
      'CONTRACT_SENT',
      'This contract was already sent. Cancel its link to change it',
      ctx.storeId,
    )
  }
  if (row.companyId !== draft.companyId) {
    throw new ContractError('CONTRACT_NOT_FOUND', 'Contract not found', ctx.storeId)
  }
  await ctx.tx
    .update(companyContract)
    .set({ ...draft, updatedAt: new Date() })
    .where(eq(companyContract.id, id))
  return { id }
}

export type SentContract = {
  id: string
  /** The private link's token. Only its hash is stored, so this is the one time it exists. */
  token: string
  expiresAt: Date
  email: string
  signerName: string | null
  snapshot: ContractSnapshot
}

/**
 * Sends a draft (freezing what the company reads), or sends a sent one again with a new link.
 * Either way any earlier link stops working. The caller emails the link in the same transaction,
 * so a failed email leaves the contract as it was.
 */
export async function sendContract(
  ctx: StoreContext,
  id: string,
  actor: string | null,
  now = new Date(),
): Promise<SentContract> {
  const row = await lockedContract(ctx, id)
  if (row.status === 'signed') throw signedRefusal(ctx)
  const invalid = (message: string) => new ContractError('CONTRACT_INVALID', message, ctx.storeId)
  const signer = row.signerCustomerId
    ? await contractSigner(ctx, row.companyId, row.signerCustomerId)
    : null
  if (!signer) throw invalid('Pick the contact who signs this contract')
  if (!signer.email) throw invalid('The contact who signs has no email address. Add one first')
  if (row.body.trim() === '') throw invalid('Write the contract text first')
  if (row.endsOn && row.endsOn < (await storeToday(ctx, now))) {
    throw invalid('The end date has already passed. Pick a later one')
  }
  const resent = row.status !== 'draft'
  const snapshot = resent
    ? (row.snapshot as ContractSnapshot)
    : await buildContractSnapshot(ctx, draftOf(row))
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + row.linkDays * DAY_MS)
  await ctx.tx
    .update(companyContract)
    .set({
      status: 'sent',
      tokenHash: contractTokenHash(token),
      tokenExpiresAt: expiresAt,
      snapshot,
      snapshotSha256: contractHash(snapshot),
      sentToName: signer.name,
      sentToEmail: signer.email,
      sentAt: now,
      viewedAt: null,
      updatedAt: now,
    })
    .where(eq(companyContract.id, id))
  await addContractEvent(ctx, id, { kind: resent ? 'resent' : 'sent', actor, createdAt: now })
  return { id, token, expiresAt, email: signer.email, signerName: signer.name, snapshot }
}

/** Takes the link back: it stops working at once and the contract is a draft again. */
export async function cancelContract(
  ctx: StoreContext,
  id: string,
  actor: string | null,
  now = new Date(),
): Promise<void> {
  const row = await lockedContract(ctx, id)
  if (row.status === 'signed') throw signedRefusal(ctx)
  if (row.status === 'draft') {
    throw new ContractError('CONTRACT_NOT_SENT', 'This contract has not been sent', ctx.storeId)
  }
  await ctx.tx
    .update(companyContract)
    .set({
      status: 'draft',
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
    .where(eq(companyContract.id, id))
  await addContractEvent(ctx, id, { kind: 'cancelled', actor, createdAt: now })
}

/** Deletes a contract nobody signed; its link stops working with it. */
export async function deleteContract(
  ctx: StoreContext,
  id: string,
): Promise<{ companyId: string }> {
  const row = await lockedContract(ctx, id)
  if (row.status === 'signed') throw signedRefusal(ctx)
  await ctx.tx.delete(companyContract).where(eq(companyContract.id, id))
  return { companyId: row.companyId }
}

/**
 * Before a company is deleted: refuses when it has a signed contract, else removes its unsigned
 * ones. Runs with contracts off too, because a signed contract outlives the setting.
 */
export async function clearCompanyContracts(ctx: StoreContext, companyId: string): Promise<void> {
  const [signed] = await ctx.tx
    .select({ id: companyContract.id })
    .from(companyContract)
    .where(and(eq(companyContract.companyId, companyId), eq(companyContract.status, 'signed')))
    .limit(1)
  if (signed) {
    throw new ContractError(
      'COMPANY_HAS_SIGNED_CONTRACT',
      'This company has a signed contract, so it cannot be deleted',
      ctx.storeId,
    )
  }
  await ctx.tx.delete(companyContract).where(eq(companyContract.companyId, companyId))
}

/** True when the company asked for a change after this version was sent. */
const CHANGE_WAITING = sql<boolean>`exists (select 1 from company_contract_event e
  where e.contract_id = "company_contract"."id" and e.kind = 'change_asked'
    and e.created_at >= "company_contract"."sent_at")`

/** A company's contracts, the latest change first. */
export async function companyContracts(ctx: StoreContext, companyId: string) {
  await requireContracts(ctx)
  const rows = await ctx.tx
    .select({
      id: companyContract.id,
      name: companyContract.name,
      paymentTerms: companyContract.paymentTerms,
      status: companyContract.status,
      updatedAt: companyContract.updatedAt,
      sentAt: companyContract.sentAt,
      viewedAt: companyContract.viewedAt,
      signedAt: companyContract.signedAt,
      signedName: companyContract.signedName,
      linkExpiresAt: companyContract.tokenExpiresAt,
      changeAsked: CHANGE_WAITING,
      draftOrder: { number: order.number, draftNumber: order.draftNumber, status: order.status },
    })
    .from(companyContract)
    .leftJoin(order, eq(order.id, companyContract.draftOrderId))
    .where(eq(companyContract.companyId, companyId))
    .orderBy(desc(companyContract.updatedAt), desc(companyContract.id))
    .limit(200)
  return rows.map(({ draftOrder, ...c }) => ({
    ...c,
    draftOrderRef: draftOrder ? orderRef(draftOrder) : null,
  }))
}

/** The contacts of a company who sign its contracts. */
export async function contractSignerIds(ctx: StoreContext, companyId: string): Promise<string[]> {
  const rows = await ctx.tx
    .select({ id: companyContractSigner.customerId })
    .from(companyContractSigner)
    .innerJoin(customer, eq(customer.id, companyContractSigner.customerId))
    .where(and(eq(companyContractSigner.companyId, companyId), eq(customer.companyId, companyId)))
    .orderBy(asc(companyContractSigner.createdAt))
  return rows.map((r) => r.id)
}

/** Marks a contact as one who signs this company's contracts, or takes that away. */
export async function setContractSigner(
  ctx: StoreContext,
  input: { companyId: string; customerId: string; signs: boolean },
): Promise<void> {
  await requireContracts(ctx)
  if (!input.signs) {
    await ctx.tx
      .delete(companyContractSigner)
      .where(eq(companyContractSigner.customerId, input.customerId))
    return
  }
  if (!(await contractSigner(ctx, input.companyId, input.customerId))) {
    throw new ContractError('CONTRACT_INVALID', 'Not a contact of this company', ctx.storeId)
  }
  await ctx.tx
    .insert(companyContractSigner)
    .values({ storeId: ctx.storeId, companyId: input.companyId, customerId: input.customerId })
    .onConflictDoUpdate({
      target: companyContractSigner.customerId,
      set: { companyId: input.companyId },
    })
}

/** One contract with everything its page shows. The link's hash never leaves core. */
export async function getContract(ctx: StoreContext, id: string) {
  await requireContracts(ctx)
  const [row] = await ctx.tx
    .select({
      contract: companyContract,
      companyName: company.name,
      draftOrder: {
        id: order.id,
        number: order.number,
        draftNumber: order.draftNumber,
        status: order.status,
        totalPaise: order.totalPaise,
        createdAt: order.placedAt,
      },
      signer: { id: customer.id, name: customer.name, email: customer.email },
    })
    .from(companyContract)
    .innerJoin(company, eq(company.id, companyContract.companyId))
    .leftJoin(order, eq(order.id, companyContract.draftOrderId))
    .leftJoin(customer, eq(customer.id, companyContract.signerCustomerId))
    .where(eq(companyContract.id, id))
  if (!row) return null
  const events = await ctx.tx
    .select({
      id: companyContractEvent.id,
      kind: companyContractEvent.kind,
      message: companyContractEvent.message,
      actor: companyContractEvent.actor,
      createdAt: companyContractEvent.createdAt,
    })
    .from(companyContractEvent)
    .where(eq(companyContractEvent.contractId, id))
    .orderBy(desc(companyContractEvent.createdAt), desc(companyContractEvent.id))
    .limit(100)
  const { tokenHash: _hash, snapshot, signature, storeId: _store, ...contract } = row.contract
  return {
    ...contract,
    companyName: row.companyName,
    snapshot: snapshot as ContractSnapshot | null,
    signature: signature as Signature | null,
    signer: row.signer,
    draftOrder: row.draftOrder
      ? {
          id: row.draftOrder.id,
          ref: orderRef(row.draftOrder),
          isDraft: row.draftOrder.status === 'draft',
          totalPaise: row.draftOrder.totalPaise,
          savedAt: row.draftOrder.createdAt,
        }
      : null,
    events,
  }
}

/** Texts this store wrote before, to start a new contract from: the latest of each name. */
export async function earlierContractTexts(ctx: StoreContext) {
  await requireContracts(ctx)
  const rows = await ctx.tx
    .select({ id: companyContract.id, name: companyContract.name, body: companyContract.body })
    .from(companyContract)
    .where(ne(companyContract.body, ''))
    .orderBy(desc(companyContract.updatedAt))
    .limit(100)
  const seen = new Set<string>()
  return rows.filter((r) => {
    if (seen.has(r.name)) return false
    seen.add(r.name)
    return seen.size <= 20
  })
}

/** The draft orders of a company's contacts, newest first, to send with a contract. */
export async function companyDraftOrders(ctx: StoreContext, companyId: string) {
  const rows = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      draftNumber: order.draftNumber,
      status: order.status,
      totalPaise: order.totalPaise,
      createdAt: order.placedAt,
      itemCount: sql<number>`(select count(*)::int from order_line l where l.order_id = "order"."id")`,
    })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .where(
      and(eq(customer.companyId, companyId), eq(order.status, 'draft'), eq(order.isTest, false)),
    )
    .orderBy(desc(order.placedAt))
    .limit(50)
  return rows.map(({ number, draftNumber, status, ...o }) => ({
    ...o,
    ref: orderRef({ number, draftNumber, status }),
  }))
}

/** When each of a company's unpaid orders is due: the payment terms it was placed on. */
export async function companyOrderDues(ctx: StoreContext, companyId: string) {
  return ctx.tx
    .select({ orderId: order.id, paymentTerms: order.paymentTerms, dueAt: order.paymentDueAt })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .where(
      and(
        eq(customer.companyId, companyId),
        eq(order.isTest, false),
        ne(order.status, 'draft'),
        ne(order.status, 'cancelled'),
        eq(order.paymentStatus, 'unpaid'),
      ),
    )
    .orderBy(desc(order.placedAt))
    .limit(500)
}
