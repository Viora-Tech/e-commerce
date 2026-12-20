/** SOURCE OF TRUTH: buildContractSnapshot, contractHash, contractTokenHash
 * WHAT:  The frozen copy the company reads, its SHA-256, and the hash a private link is kept as.
 * WHY:   What was signed must be provably what was sent: the copy is written once, hashed over a
 *        fixed key order (Postgres reorders jsonb keys), and checked again when it is signed.
 */
import { createHash } from 'node:crypto'
import { company, customer, order, orderLine, store } from '@commerce/db'
import { and, asc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { orderRef } from '../order/draft-ref'
import { type ContractDraft, type ContractSnapshot, fillContractText } from './client'
import { ContractError } from './errors'
import { catalogRupeePrices, shownVariantTitle } from './prices'

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

/** The same value as JSON always written with its keys in order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

export const contractHash = (snapshot: ContractSnapshot): string => sha256(canonical(snapshot))

/** What is stored of a private link: never the link itself. */
export const contractTokenHash = (token: string): string => sha256(token)

type SnapshotInput = Omit<ContractDraft, 'linkDays' | 'templateKey'>

/** The contact who signs: in this company, with their name and email. */
export async function contractSigner(ctx: StoreContext, companyId: string, customerId: string) {
  const [row] = await ctx.tx
    .select({ id: customer.id, name: customer.name, email: customer.email })
    .from(customer)
    .where(and(eq(customer.id, customerId), eq(customer.companyId, companyId)))
  return row ?? null
}

async function draftOrderCopy(
  ctx: StoreContext,
  companyId: string,
  orderId: string,
): Promise<NonNullable<ContractSnapshot['draftOrder']>> {
  const [draft] = await ctx.tx
    .select({
      id: order.id,
      number: order.number,
      draftNumber: order.draftNumber,
      status: order.status,
      totalPaise: order.totalPaise,
    })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .where(and(eq(order.id, orderId), eq(order.status, 'draft'), eq(customer.companyId, companyId)))
  if (!draft) {
    throw new ContractError(
      'CONTRACT_INVALID',
      'That draft order was placed, deleted or is not this company’s. Pick another or remove it',
      ctx.storeId,
    )
  }
  const lines = await ctx.tx
    .select({
      title: orderLine.title,
      variantTitle: orderLine.variantTitle,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
    })
    .from(orderLine)
    .where(eq(orderLine.orderId, draft.id))
    .orderBy(asc(orderLine.id))
  return {
    id: draft.id,
    ref: orderRef(draft),
    lines: lines.map((l, i) => ({
      ...l,
      n: i + 1,
      title: l.title ?? '',
      variantTitle: shownVariantTitle(l.variantTitle),
    })),
    totalPaise: draft.totalPaise,
  }
}

/** What the company would read right now: the preview, and what Send freezes. */
export async function buildContractSnapshot(
  ctx: StoreContext,
  input: SnapshotInput,
): Promise<ContractSnapshot> {
  const [names] = await ctx.tx
    .select({ company: company.name, store: store.name })
    .from(company)
    .innerJoin(store, eq(store.id, company.storeId))
    .where(eq(company.id, input.companyId))
  if (!names) throw new ContractError('CONTRACT_NOT_FOUND', 'Company not found', ctx.storeId)
  const priceList = input.catalogId ? await catalogRupeePrices(ctx, input.catalogId) : null
  if (input.catalogId && !priceList) {
    throw new ContractError(
      'CONTRACT_INVALID',
      'That price list was deleted. Pick another or remove it',
      ctx.storeId,
    )
  }
  const signer = input.signerCustomerId
    ? await contractSigner(ctx, input.companyId, input.signerCustomerId)
    : null
  return {
    v: 1,
    name: input.name,
    storeName: names.store,
    companyName: names.company,
    text: fillContractText(input.body, {
      company: names.company,
      store: names.store,
      paymentTerms: input.paymentTerms,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
    }),
    paymentTerms: input.paymentTerms,
    startsOn: input.startsOn,
    endsOn: input.endsOn ?? null,
    priceList,
    draftOrder: input.draftOrderId
      ? await draftOrderCopy(ctx, input.companyId, input.draftOrderId)
      : null,
    signerName: signer?.name ?? null,
  }
}
