/** SOURCE OF TRUTH: Companies tests — WHAT: a company's amount spent adds up its contacts' kept payments and leaves cancelled orders out; deleting a company only unlinks its contacts; contacts move between companies / WHY: Customers > Companies (30 Nov 2026) */
import { company, createDb, customer, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { seedStore } from '../testing/usage-seed'
import {
  addCompanyContact,
  createCompany,
  deleteCompany,
  getCompany,
  listCompanies,
  removeCompanyContact,
} from './companies'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

async function addCustomer(storeId: string, email: string) {
  const [row] = await owner.insert(customer).values({ storeId, email, name: email }).returning()
  return row?.id as string
}

async function addOrder(
  storeId: string,
  customerId: string,
  o: { number: number; total: number; payment: string; status?: string },
) {
  await owner.execute(sql`
    insert into "order" (id, store_id, number, customer_id, subtotal_paise, total_paise, status,
      payment_status)
    values (gen_random_uuid(), ${storeId}, ${o.number}, ${customerId}, ${o.total}, ${o.total},
      ${o.status ?? 'open'}, ${o.payment})`)
}

describe('companies', () => {
  it('adds up the contacts’ orders and leaves cancelled ones out of amount spent', async () => {
    const storeId = await seedStore(owner, 'companies-spent')
    const a = await addCustomer(storeId, 'buyer-a@example.test')
    const b = await addCustomer(storeId, 'buyer-b@example.test')
    const outsider = await addCustomer(storeId, 'someone@example.test')
    await addOrder(storeId, a, { number: 1, total: 10_000, payment: 'paid' })
    await addOrder(storeId, b, { number: 2, total: 25_000, payment: 'paid' })
    // Paid then cancelled (not yet refunded): the customer page may count it, a company does not.
    await addOrder(storeId, a, { number: 3, total: 40_000, payment: 'paid', status: 'cancelled' })
    await addOrder(storeId, b, { number: 4, total: 5_000, payment: 'paid', status: 'draft' })
    await addOrder(storeId, outsider, { number: 5, total: 99_000, payment: 'paid' })

    const result = await withStore(app, storeId, async (tx) => {
      const made = await createCompany(tx, storeId, { name: 'Acme Traders', gstin: null })
      const id = made?.id as string
      expect(await addCompanyContact(tx, id, a)).toEqual({ id: a })
      expect(await addCompanyContact(tx, id, b)).toEqual({ id: b })
      return { list: await listCompanies(tx), one: await getCompany(tx, id) }
    })

    expect(result.list).toHaveLength(1)
    expect(result.list[0]).toMatchObject({
      name: 'Acme Traders',
      contactCount: 2,
      orderCount: 3,
      spentPaise: 35_000,
    })
    expect(result.one?.totals).toEqual({ contactCount: 2, orderCount: 3, spentPaise: 35_000 })
    expect(result.one?.orders.map((o) => o.number).sort()).toEqual([1, 2, 3])
  })

  it('finds a company by name or GSTIN', async () => {
    const storeId = await seedStore(owner, 'companies-search')
    await withStore(app, storeId, async (tx) => {
      await createCompany(tx, storeId, { name: 'Acme Traders', gstin: '06AAACW1234A1Z5' })
      await createCompany(tx, storeId, { name: 'Blue Office Supplies' })
      expect((await listCompanies(tx, { search: 'blue' })).map((c) => c.name)).toEqual([
        'Blue Office Supplies',
      ])
      expect((await listCompanies(tx, { search: 'aaacw' })).map((c) => c.name)).toEqual([
        'Acme Traders',
      ])
    })
  })

  it('delete only unlinks the contacts; they stay customers', async () => {
    const storeId = await seedStore(owner, 'companies-delete')
    const a = await addCustomer(storeId, 'buyer-a@example.test')
    const out = await withStore(app, storeId, async (tx) => {
      const made = await createCompany(tx, storeId, { name: 'Acme Traders' })
      const id = made?.id as string
      await addCompanyContact(tx, id, a)
      return { id, deleted: await deleteCompany(tx, storeId, id) }
    })
    expect(out.deleted).toEqual({ deleted: true })
    const [left] = await owner.select().from(customer).where(eq(customer.id, a))
    expect(left?.companyId).toBeNull()
    expect(await owner.select().from(company).where(eq(company.id, out.id))).toEqual([])
  })

  it('moves a contact between companies and removes only its own', async () => {
    const storeId = await seedStore(owner, 'companies-move')
    const a = await addCustomer(storeId, 'buyer-a@example.test')
    await withStore(app, storeId, async (tx) => {
      const one = (await createCompany(tx, storeId, { name: 'One' }))?.id as string
      const two = (await createCompany(tx, storeId, { name: 'Two' }))?.id as string
      await addCompanyContact(tx, one, a)
      await addCompanyContact(tx, two, a)
      expect((await getCompany(tx, one))?.contacts).toEqual([])
      expect(await removeCompanyContact(tx, one, a)).toEqual({ removed: false })
      expect(await removeCompanyContact(tx, two, a)).toEqual({ removed: true })
      expect((await getCompany(tx, two))?.contacts).toEqual([])
    })
  })

  it('cannot link a customer to another store’s company', async () => {
    const mine = await seedStore(owner, 'companies-mine')
    const theirs = await seedStore(owner, 'companies-theirs')
    const a = await addCustomer(mine, 'buyer-a@example.test')
    const foreign = await withStore(app, theirs, (tx) => createCompany(tx, theirs, { name: 'X' }))
    const linked = await withStore(app, mine, (tx) =>
      addCompanyContact(tx, foreign?.id as string, a),
    )
    expect(linked).toBeNull()
  })
})
