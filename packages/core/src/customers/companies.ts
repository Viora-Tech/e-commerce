/** SOURCE OF TRUTH: Customers > Companies (B2B) — WHAT: list, read, create, change and delete a company, and link or unlink its contacts (customers, one company each); a company's orders and "Amount spent" are its contacts' orders, cancelled ones left out / WHY: merchants who sell to businesses keep the business (GSTIN, billing and shipping address) once and see every buyer at it together, as in Shopify's Companies */
import type { CustomerAddress, StoreTx } from '@commerce/db'
import { company, customer, order } from '@commerce/db'
import { and, asc, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm'
import { clearCompanyContracts } from '../contracts/service'
import { companySpentSql } from './spent'

/** The fields staff type on a company; the API has already checked the GSTIN. */
export type CompanyInput = {
  name: string
  gstin?: string | null | undefined
  note?: string | null | undefined
  billingAddress?: CustomerAddress | null | undefined
  shippingAddress?: CustomerAddress | null | undefined
}

const LIST_MAX = 500
const ORDERS_SHOWN = 10

/** Qualified in full: drizzle drops the table name of a one-table select inside `sql`. */
const COMPANY_ID = sql.raw(`"company"."id"`)

/** `%term%` with LIKE's wildcards escaped, so a typed `_` or `%` matches itself. */
function likeTerm(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/** Orders a company's contacts placed (drafts and test orders never count). */
function companyOrderCountSql() {
  return sql<number>`(select count(*)::int from "order" o
    join "customer" c on c.id = o.customer_id
    where c.company_id = ${COMPANY_ID} and o.status <> 'draft' and not o.is_test)`
}

/** The Companies list: name, GSTIN and each company's contacts, orders and amount spent. */
export async function listCompanies(tx: StoreTx, filters: { search?: string | undefined } = {}) {
  const term = filters.search?.trim()
  const where = term
    ? or(ilike(company.name, likeTerm(term)), ilike(company.gstin, likeTerm(term)))
    : undefined
  return tx
    .select({
      id: company.id,
      name: company.name,
      gstin: company.gstin,
      createdAt: company.createdAt,
      contactCount: sql<number>`(select count(*)::int from "customer" c
        where c.company_id = ${COMPANY_ID})`,
      orderCount: companyOrderCountSql(),
      spentPaise: companySpentSql(COMPANY_ID).mapWith(Number),
    })
    .from(company)
    .where(where)
    .orderBy(asc(company.name))
    .limit(LIST_MAX)
}

/** One company with its contacts, its latest orders and the summary strip's figures. */
export async function getCompany(tx: StoreTx, id: string) {
  const [row] = await tx
    .select({
      company,
      orderCount: companyOrderCountSql(),
      spentPaise: companySpentSql(COMPANY_ID).mapWith(Number),
    })
    .from(company)
    .where(eq(company.id, id))
  if (!row) return null
  const [contacts, orders] = await Promise.all([
    tx
      .select({
        id: customer.id,
        name: customer.name,
        email: customer.email,
        orderCount: sql<number>`(select count(*)::int from "order" o
          where o.customer_id = "customer"."id" and o.status <> 'draft' and not o.is_test)`,
      })
      .from(customer)
      .where(eq(customer.companyId, id))
      .orderBy(asc(customer.name), asc(customer.email)),
    tx
      .select({
        id: order.id,
        number: order.number,
        status: order.status,
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: order.fulfillmentStatus,
        totalPaise: order.totalPaise,
        placedAt: order.placedAt,
        customerId: customer.id,
        customerName: customer.name,
        customerEmail: customer.email,
      })
      .from(order)
      .innerJoin(customer, eq(customer.id, order.customerId))
      .where(
        and(eq(customer.companyId, id), sql`${order.status} <> 'draft'`, eq(order.isTest, false)),
      )
      .orderBy(desc(order.placedAt))
      .limit(ORDERS_SHOWN),
  ])
  return {
    ...row.company,
    contacts,
    orders,
    totals: {
      contactCount: contacts.length,
      orderCount: row.orderCount,
      spentPaise: row.spentPaise,
    },
  }
}

export async function createCompany(tx: StoreTx, storeId: string, input: CompanyInput) {
  const [row] = await tx
    .insert(company)
    .values({
      storeId,
      name: input.name,
      gstin: input.gstin ?? null,
      note: input.note ?? null,
      billingAddress: input.billingAddress ?? null,
      shippingAddress: input.shippingAddress ?? null,
    })
    .returning()
  return row ?? null
}

/** Changes the fields given; a field left out stays as it is. */
export async function updateCompany(
  tx: StoreTx,
  id: string,
  patch: { [K in keyof CompanyInput]?: CompanyInput[K] | undefined },
) {
  const set: Partial<typeof company.$inferInsert> = { updatedAt: new Date() }
  if (patch.name !== undefined) set.name = patch.name
  if (patch.gstin !== undefined) set.gstin = patch.gstin
  if (patch.note !== undefined) set.note = patch.note
  if (patch.billingAddress !== undefined) set.billingAddress = patch.billingAddress
  if (patch.shippingAddress !== undefined) set.shippingAddress = patch.shippingAddress
  const [row] = await tx.update(company).set(set).where(eq(company.id, id)).returning()
  return row ?? null
}

/**
 * Deletes the company. Its contacts stay as customers, only unlinked; their orders are kept. One
 * with a signed contract is refused (`ContractError`); its unsigned contracts go with it.
 */
export async function deleteCompany(tx: StoreTx, storeId: string, id: string) {
  await clearCompanyContracts({ tx, storeId }, id)
  await tx.update(customer).set({ companyId: null }).where(eq(customer.companyId, id))
  const gone = await tx.delete(company).where(eq(company.id, id)).returning({ id: company.id })
  return { deleted: gone.length > 0 }
}

/**
 * Makes the customer a contact of the company. A customer has one company, so this moves them
 * from any other. Null when the company or the customer is not this store's.
 */
export async function addCompanyContact(tx: StoreTx, companyId: string, customerId: string) {
  const [own] = await tx.select({ id: company.id }).from(company).where(eq(company.id, companyId))
  if (!own) return null
  const [row] = await tx
    .update(customer)
    .set({ companyId, updatedAt: new Date() })
    .where(and(eq(customer.id, customerId), isNull(customer.anonymisedAt)))
    .returning({ id: customer.id })
  return row ?? null
}

/** Unlinks the customer from the company; nothing happens if they are not its contact. */
export async function removeCompanyContact(tx: StoreTx, companyId: string, customerId: string) {
  const rows = await tx
    .update(customer)
    .set({ companyId: null, updatedAt: new Date() })
    .where(and(eq(customer.id, customerId), eq(customer.companyId, companyId)))
    .returning({ id: customer.id })
  return { removed: rows.length > 0 }
}

/** The company a customer is a contact of, for the customer page's Business card. */
export async function companyOfCustomer(tx: StoreTx, customerId: string) {
  const [row] = await tx
    .select({ id: company.id, name: company.name, gstin: company.gstin })
    .from(customer)
    .innerJoin(company, eq(company.id, customer.companyId))
    .where(eq(customer.id, customerId))
  return row ?? null
}
