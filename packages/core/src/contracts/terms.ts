/** SOURCE OF TRUTH: contractInForce, contractDraftTerms — WHAT: the signed contract a company's orders follow today, and what it gives a new draft order (payment terms and prices) / WHY: the company page, the contract page and the draft order form must agree on which contract counts; checkout never asks */
import { companyContract, customer } from '@commerce/db'
import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { storeToday } from '../gift-cards/service'
import type { ContractSnapshot } from './client'
import { catalogRupeePrices } from './prices'
import { contractsOn } from './settings'

/** The latest signed contract that has started and not ended, or null. */
export async function contractInForce(ctx: StoreContext, companyId: string, now = new Date()) {
  if (!(await contractsOn(ctx))) return null
  const today = await storeToday(ctx, now)
  const [row] = await ctx.tx
    .select()
    .from(companyContract)
    .where(
      and(
        eq(companyContract.companyId, companyId),
        eq(companyContract.status, 'signed'),
        lte(companyContract.startsOn, today),
        or(isNull(companyContract.endsOn), gte(companyContract.endsOn, today)),
      ),
    )
    .orderBy(desc(companyContract.signedAt), desc(companyContract.id))
    .limit(1)
  if (!row) return null
  const snapshot = row.snapshot as ContractSnapshot
  return {
    id: row.id,
    name: row.name,
    paymentTerms: row.paymentTerms,
    signedAt: row.signedAt,
    endsOn: row.endsOn,
    catalogId: row.catalogId,
    snapshot,
  }
}

/**
 * What a new draft order for this customer starts with: the signed payment terms, and the price
 * list's price of each product asked about. The signed price wins; a product added to the price
 * list since is at that list's price today. Null for a customer no signed contract covers.
 */
export async function contractDraftTerms(
  ctx: StoreContext,
  input: { customerId: string; variantIds: string[] },
  now = new Date(),
) {
  if (!(await contractsOn(ctx))) return null
  const [buyer] = await ctx.tx
    .select({ companyId: customer.companyId })
    .from(customer)
    .where(eq(customer.id, input.customerId))
  const contract = buyer?.companyId ? await contractInForce(ctx, buyer.companyId, now) : null
  if (!contract) return null
  const { snapshot } = contract
  const agreed = new Map(snapshot.priceList?.prices.map((p) => [p.variantId, p.pricePaise]))
  const added = input.variantIds.filter((id) => !agreed.has(id))
  const live =
    contract.catalogId && added.length > 0
      ? await catalogRupeePrices(ctx, contract.catalogId, { variantIds: added, activeOnly: true })
      : null
  for (const p of live?.prices ?? []) agreed.set(p.variantId, p.pricePaise)
  return {
    contractId: contract.id,
    name: contract.name,
    companyId: buyer?.companyId as string,
    companyName: snapshot.companyName,
    paymentTerms: contract.paymentTerms,
    priceListName: snapshot.priceList?.name ?? null,
    prices: input.variantIds.flatMap((variantId) => {
      const pricePaise = agreed.get(variantId)
      return pricePaise === undefined ? [] : [{ variantId, pricePaise }]
    }),
  }
}
