/** SOURCE OF TRUTH: company contract tests — WHAT: off by default, draft → sent → viewed → signed and back, the private link (hash only, expiry, replaced, cancelled), one signature per contract, the frozen text, no change or delete once signed, and what a signed contract gives a new draft order / WHY: the promises of Customers › Companies › Contracts (20 Dec 2026) */
import {
  catalog,
  catalogPrice,
  company,
  companyContract,
  companyContractEvent,
  createDb,
  customer,
  order,
  orderLine,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { deleteCompany } from '../customers/companies'
import { mergeCustomers } from '../customers/merge'
import { deleteStoreRows } from '../store-data/delete'
import { seedStore } from '../testing/usage-seed'
import type { ContractDraftInput, ContractSignInput, ContractSnapshot } from './client'
import {
  cancelContract,
  companyContracts,
  contractSignerIds,
  deleteContract,
  getContract,
  saveContract,
  sendContract,
  setContractSigner,
} from './service'
import { contractsOn } from './settings'
import { askContractChange, contractForToken, markContractViewed, signContract } from './signing'
import { contractHash } from './snapshot'
import { contractDraftTerms, contractInForce } from './terms'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

const NOW = new Date('2026-12-20T06:00:00Z')
const day = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000)
const one = <T>(rows: T[]): T => {
  const [row] = rows
  if (!row) throw new Error('seed')
  return row
}

async function seed(slug: string, opts: { on?: boolean } = {}) {
  const storeId = await seedStore(owner, slug)
  if (opts.on !== false) {
    await owner
      .update(store)
      .set({ preferences: { contracts: { enabled: true } } })
      .where(eq(store.id, storeId))
  }
  const acme = one(
    await owner.insert(company).values({ storeId, name: 'Example Traders' }).returning(),
  )
  const priya = one(
    await owner
      .insert(customer)
      .values({ storeId, email: 'priya@example.test', name: 'Priya Nair', companyId: acme.id })
      .returning(),
  )
  const pad = one(
    await owner
      .insert(product)
      .values({ storeId, title: 'Glass pad', handle: 'glass-pad', status: 'active' })
      .returning(),
  )
  const [black, white] = await owner
    .insert(variant)
    .values([
      { storeId, productId: pad.id, title: 'Black', sku: 'PAD-B', pricePaise: 100_000 },
      { storeId, productId: pad.id, title: 'White', sku: 'PAD-W', pricePaise: 100_000 },
    ])
    .returning()
  const trade = one(
    await owner
      .insert(catalog)
      .values({ storeId, name: 'Trade price list', scope: 'all', priceAdjustmentBp: -1_000 })
      .returning(),
  )
  await owner.insert(catalogPrice).values({
    storeId,
    catalogId: trade.id,
    variantId: white?.id as string,
    currency: 'INR',
    amountMinor: 75_000,
  })
  const draft = one(
    await owner
      .insert(order)
      .values({
        storeId,
        number: -12,
        draftNumber: 12,
        draftSource: 'staff',
        status: 'draft',
        customerId: priya.id,
        subtotalPaise: 180_000,
        totalPaise: 180_000,
      })
      .returning(),
  )
  await owner.insert(orderLine).values({
    storeId,
    orderId: draft.id,
    variantId: black?.id as string,
    title: 'Glass pad',
    variantTitle: 'Black',
    quantity: 2,
    unitPricePaise: 90_000,
  })
  const input: ContractDraftInput = {
    companyId: acme.id,
    name: 'Supply agreement 2027',
    templateKey: 'supply',
    body: '1. Supply\n{store} supplies {company}.\n\n2. Payment\nPaid {payment}, until {end}.',
    catalogId: trade.id,
    paymentTerms: 'net_30',
    startsOn: '2026-12-20',
    endsOn: '2027-12-31',
    draftOrderId: draft.id,
    signerCustomerId: priya.id,
  }
  const run = <T>(fn: (ctx: StoreContext) => Promise<T>) =>
    withStore(app, storeId, (tx) => fn({ tx, storeId }))
  return {
    storeId,
    companyId: acme.id,
    priyaId: priya.id,
    padId: pad.id,
    blackId: black?.id as string,
    whiteId: white?.id as string,
    catalogId: trade.id,
    draftId: draft.id,
    input,
    run,
  }
}
type Seed = Awaited<ReturnType<typeof seed>>

const sent = (s: Seed, extra: Partial<ContractDraftInput> = {}) =>
  s.run(async (ctx) => {
    const { id } = await saveContract(ctx, { ...s.input, ...extra }, 'staff@x.in')
    return sendContract(ctx, id, 'staff@x.in', NOW)
  })

const signature: ContractSignInput['signature'] = [
  [
    [10, 100],
    [120, 40],
    [240, 150],
  ],
  [[300, 90]],
]
const signInput = (shown: string): ContractSignInput => ({
  name: 'Priya Nair',
  signature,
  agreed: true,
  shown,
})
const FROM = { ip: '203.0.113.9', userAgent: 'Test Phone' }

const sign = (s: Seed, token: string, input?: Partial<ContractSignInput>, now = NOW) =>
  s.run(async (ctx) => {
    const open = await contractForToken(ctx, token, now)
    if (!open) throw new Error('link closed')
    return signContract(ctx, token, { ...signInput(open.sha256), ...input }, FROM, now)
  })

describe('contracts are off until the store turns them on', () => {
  it('refuses every action and opens no link', async () => {
    const s = await seed('contracts-off', { on: false })
    await s.run(async (ctx) => {
      expect(await contractsOn(ctx)).toBe(false)
      await expect(companyContracts(ctx, s.companyId)).rejects.toMatchObject({
        code: 'CONTRACTS_OFF',
      })
      await expect(saveContract(ctx, s.input, null)).rejects.toMatchObject({
        code: 'CONTRACTS_OFF',
      })
      expect(await contractInForce(ctx, s.companyId)).toBeNull()
      expect(
        await contractDraftTerms(ctx, { customerId: s.priyaId, variantIds: [s.blackId] }),
      ).toBeNull()
    })
  })

  it('closes links already sent when it is turned off again', async () => {
    const s = await seed('contracts-turned-off')
    const { token } = await sent(s)
    expect(await s.run((ctx) => contractForToken(ctx, token, NOW))).not.toBeNull()
    await owner.update(store).set({ preferences: {} }).where(eq(store.id, s.storeId))
    expect(await s.run((ctx) => contractForToken(ctx, token, NOW))).toBeNull()
    await expect(sign(s, token)).rejects.toThrow('link closed')
  })
})

describe('writing and sending', () => {
  it('fills in the blanks and freezes the text, prices and draft order when sent', async () => {
    const s = await seed('contracts-freeze')
    const link = await sent(s)
    expect(link.snapshot.text).toContain('Store contracts-freeze supplies Example Traders.')
    expect(link.snapshot.text).toContain('Paid within 30 days of its date, until 31 Dec 2027.')
    expect(link.snapshot.priceList?.prices.map((p) => [p.variantTitle, p.pricePaise])).toEqual([
      ['Black', 90_000],
      ['White', 75_000],
    ])
    expect(link.snapshot.draftOrder).toMatchObject({ ref: 'D12', totalPaise: 180_000 })

    // The shop renames everything and changes the price: the sent copy does not move.
    await owner.update(company).set({ name: 'Renamed' }).where(eq(company.id, s.companyId))
    await owner.update(variant).set({ pricePaise: 1 }).where(eq(variant.id, s.blackId))
    const open = await s.run((ctx) => contractForToken(ctx, link.token, NOW))
    expect(open?.snapshot).toEqual(link.snapshot)
    expect(contractHash(open?.snapshot as ContractSnapshot)).toBe(open?.sha256)
  })

  it('keeps only the hash of the link', async () => {
    const s = await seed('contracts-hash')
    const { id, token } = await sent(s)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const rows = await owner.execute(
      sql`select to_jsonb(c)::text as row from company_contract c where id = ${id}`,
    )
    expect(String(rows[0]?.row)).not.toContain(token)
    const seen = await s.run((ctx) => getContract(ctx, id))
    expect(Object.keys(seen ?? {})).not.toContain('tokenHash')
  })

  it('refuses to change a sent contract until its link is cancelled', async () => {
    const s = await seed('contracts-edit')
    const { id, token } = await sent(s)
    await s.run(async (ctx) => {
      await expect(saveContract(ctx, { ...s.input, id }, null)).rejects.toMatchObject({
        code: 'CONTRACT_SENT',
      })
      await cancelContract(ctx, id, 'staff@x.in', NOW)
      expect(await contractForToken(ctx, token, NOW)).toBeNull()
      await saveContract(ctx, { ...s.input, id, name: 'Second go' }, null)
      expect(await getContract(ctx, id)).toMatchObject({ status: 'draft', name: 'Second go' })
    })
  })

  it('stops the old link when it is sent again', async () => {
    const s = await seed('contracts-resend')
    const first = await sent(s)
    const second = await s.run((ctx) => sendContract(ctx, first.id, null, day(1)))
    await s.run(async (ctx) => {
      expect(await contractForToken(ctx, first.token, day(1))).toBeNull()
      expect(await contractForToken(ctx, second.token, day(1))).not.toBeNull()
    })
  })

  it('needs a contact of the company with an email, some text and an end date ahead', async () => {
    const s = await seed('contracts-needs')
    const outsider = one(
      await owner
        .insert(customer)
        .values({ storeId: s.storeId, email: 'x@example.test', name: 'X' })
        .returning(),
    )
    await expect(
      s.run((ctx) => saveContract(ctx, { ...s.input, signerCustomerId: outsider.id }, null)),
    ).rejects.toMatchObject({ code: 'CONTRACT_INVALID' })
    await expect(sent(s, { signerCustomerId: null })).rejects.toThrow('Pick the contact')
    await expect(sent(s, { body: ' ' })).rejects.toThrow('Write the contract text')
    await expect(sent(s, { startsOn: '2026-01-01', endsOn: '2026-06-01' })).rejects.toThrow(
      'already passed',
    )
    await expect(sent(s, { endsOn: '2026-01-01' })).rejects.toThrow('on or after the start')
  })

  it('refuses a draft order of someone outside the company', async () => {
    const s = await seed('contracts-foreign-draft')
    await owner.update(order).set({ customerId: null }).where(eq(order.id, s.draftId))
    await expect(sent(s)).rejects.toThrow('draft order')
  })
})

describe('the private link', () => {
  it('stops on its last day and answers nothing for a wrong one', async () => {
    const s = await seed('contracts-expiry')
    const { token } = await sent(s)
    await s.run(async (ctx) => {
      expect(await contractForToken(ctx, token, day(13))).not.toBeNull()
      expect(await contractForToken(ctx, token, day(14))).toBeNull()
      expect(await contractForToken(ctx, 'A'.repeat(43), NOW)).toBeNull()
      expect(await contractForToken(ctx, "' or 1=1", NOW)).toBeNull()
      await expect(
        signContract(ctx, token, signInput('0'.repeat(64)), FROM, day(14)),
      ).rejects.toMatchObject({ code: 'CONTRACT_LINK_GONE' })
    })
  })

  it('opens nothing in another store', async () => {
    const s = await seed('contracts-store-a')
    const other = await seed('contracts-store-b')
    const { token, id } = await sent(s)
    await other.run(async (ctx) => {
      expect(await contractForToken(ctx, token, NOW)).toBeNull()
      expect(await getContract(ctx, id)).toBeNull()
      await expect(cancelContract(ctx, id, null)).rejects.toMatchObject({
        code: 'CONTRACT_NOT_FOUND',
      })
    })
  })

  it('is viewed only when the page says so, once', async () => {
    const s = await seed('contracts-viewed')
    const { id, token } = await sent(s)
    await s.run(async (ctx) => {
      await contractForToken(ctx, token, NOW)
      expect((await getContract(ctx, id))?.status).toBe('sent')
      await markContractViewed(ctx, token, day(1))
      await markContractViewed(ctx, token, day(2))
      const seen = await getContract(ctx, id)
      expect(seen).toMatchObject({ status: 'viewed', viewedAt: day(1) })
      expect(seen?.events.filter((e) => e.kind === 'viewed')).toHaveLength(1)
    })
  })

  it('takes a change request, shows it to the merchant, and only so many', async () => {
    const s = await seed('contracts-change')
    const { id, token } = await sent(s)
    await s.run(async (ctx) => {
      await askContractChange(ctx, token, ' 45 days please ', day(1))
      await expect(askContractChange(ctx, token, '  ', day(1))).rejects.toThrow('Write what')
      expect((await companyContracts(ctx, s.companyId))[0]?.changeAsked).toBe(true)
      expect((await getContract(ctx, id))?.events[0]).toMatchObject({
        kind: 'change_asked',
        message: '45 days please',
      })
      for (let i = 0; i < 9; i++) await askContractChange(ctx, token, `again ${i}`, day(1))
      await expect(askContractChange(ctx, token, 'more', day(1))).rejects.toThrow('several')
      // Sent again after the change: nothing is waiting any more.
      await sendContract(ctx, id, null, day(2))
      expect((await companyContracts(ctx, s.companyId))[0]?.changeAsked).toBe(false)
    })
  })
})

describe('signing', () => {
  it('keeps the name, drawing, time, address and device, and places no order', async () => {
    const s = await seed('contracts-sign')
    const { id, token, snapshot } = await sent(s)
    expect(await sign(s, token)).toMatchObject({ already: false })
    const seen = await s.run((ctx) => getContract(ctx, id))
    expect(seen).toMatchObject({
      status: 'signed',
      signedName: 'Priya Nair',
      signature,
      signedIp: FROM.ip,
      signedUserAgent: FROM.userAgent,
      snapshot,
      draftOrder: { isDraft: true, ref: 'D12' },
    })
  })

  it('signs once when pressed twice at the same moment', async () => {
    const s = await seed('contracts-double')
    const { id, token } = await sent(s)
    const both = await Promise.all([sign(s, token), sign(s, token, { name: 'Second Press' })])
    expect(both.map((r) => r.already).sort()).toEqual([false, true])
    expect(both[0]?.signed.name).toBe(both[1]?.signed.name)
    const events = await owner
      .select()
      .from(companyContractEvent)
      .where(eq(companyContractEvent.contractId, id))
    expect(events.filter((e) => e.kind === 'signed')).toHaveLength(1)
  })

  it('refuses a page left open on another version', async () => {
    const s = await seed('contracts-two-tabs')
    const first = await sent(s)
    const old = await s.run((ctx) => contractForToken(ctx, first.token, NOW))
    const second = await s.run(async (ctx) => {
      await cancelContract(ctx, first.id, null, NOW)
      await saveContract(ctx, { ...s.input, id: first.id, body: 'Another text' }, null)
      return sendContract(ctx, first.id, null, NOW)
    })
    await expect(sign(s, first.token)).rejects.toThrow('link closed')
    await expect(sign(s, second.token, { shown: old?.sha256 as string })).rejects.toMatchObject({
      code: 'CONTRACT_CHANGED',
    })
  })

  it('refuses a missing tick, an empty name and anything but a real drawing', async () => {
    const s = await seed('contracts-bad-sign')
    const { token } = await sent(s)
    const bad: Record<string, unknown>[] = [
      { agreed: false },
      { name: ' ' },
      { signature: [] },
      { signature: [[[5, 5]]] },
      {
        signature: [
          [
            [0, 0],
            [9_000, 10],
          ],
        ],
      },
      { signature: '<svg onload=alert(1)>' },
      {
        signature: [
          [
            ['<script>', 1],
            [100, 100],
          ],
        ],
      },
      {
        signature: Array.from({ length: 61 }, () => [
          [0, 0],
          [100, 100],
        ]),
      },
    ]
    for (const input of bad) {
      await expect(sign(s, token, input as Partial<ContractSignInput>)).rejects.toThrow()
    }
    expect((await s.run((ctx) => contractForToken(ctx, token, NOW)))?.signed).toBeNull()
  })

  it('is final: no edit, cancel, resend or delete, and the database refuses it too', async () => {
    const s = await seed('contracts-final')
    const { id, token } = await sent(s)
    await sign(s, token)
    for (const act of [
      (ctx: StoreContext): Promise<unknown> => saveContract(ctx, { ...s.input, id }, null),
      (ctx: StoreContext) => cancelContract(ctx, id, null),
      (ctx: StoreContext) => sendContract(ctx, id, null, NOW),
      (ctx: StoreContext) => deleteContract(ctx, id),
    ]) {
      await expect(s.run<unknown>(act)).rejects.toMatchObject({ code: 'CONTRACT_SIGNED' })
    }
    await expect(s.run((ctx) => deleteCompany(ctx.tx, s.storeId, s.companyId))).rejects.toThrow(
      'signed contract, so it cannot be deleted',
    )
    await expect(
      owner.update(companyContract).set({ signedName: 'X' }).where(eq(companyContract.id, id)),
    ).rejects.toThrow()
    await expect(owner.delete(companyContract).where(eq(companyContract.id, id))).rejects.toThrow()
    // What erasure and a deleted draft order need is still allowed.
    await owner
      .update(companyContract)
      .set({ signedIp: null, signedUserAgent: null, sentToEmail: null, draftOrderId: null })
      .where(eq(companyContract.id, id))
  })

  it('goes with its store when the store is closed', async () => {
    const s = await seed('contracts-close')
    const { token } = await sent(s)
    await sign(s, token)
    await s.run((ctx) => deleteStoreRows(ctx.tx, s.storeId))
    expect(await owner.select().from(companyContract)).toEqual([])
  })
})

describe('what is around a contract', () => {
  it('deletes an unsigned contract, alone or with its company', async () => {
    const s = await seed('contracts-delete')
    const a = await sent(s)
    const b = await sent(s)
    await s.run(async (ctx) => {
      expect(await deleteContract(ctx, a.id)).toEqual({ companyId: s.companyId })
      expect(await contractForToken(ctx, a.token, NOW)).toBeNull()
      expect(await deleteCompany(ctx.tx, s.storeId, s.companyId)).toEqual({ deleted: true })
      expect(await contractForToken(ctx, b.token, NOW)).toBeNull()
    })
  })

  it('counts a signing contact only while they are in the company', async () => {
    const s = await seed('contracts-signers')
    await s.run((ctx) =>
      setContractSigner(ctx, { companyId: s.companyId, customerId: s.priyaId, signs: true }),
    )
    expect(await s.run((ctx) => contractSignerIds(ctx, s.companyId))).toEqual([s.priyaId])
    await owner.update(customer).set({ companyId: null }).where(eq(customer.id, s.priyaId))
    expect(await s.run((ctx) => contractSignerIds(ctx, s.companyId))).toEqual([])
  })

  it('follows a merged customer', async () => {
    const s = await seed('contracts-merge')
    const { id } = await sent(s)
    const kept = one(
      await owner
        .insert(customer)
        .values({ storeId: s.storeId, email: 'kept@example.test', name: 'Priya N' })
        .returning(),
    )
    await s.run((ctx) =>
      mergeCustomers(ctx, {
        keepId: kept.id,
        mergeId: s.priyaId,
        actor: { type: 'staff', id: 'u1', label: 'staff' },
      }),
    )
    const [row] = await owner.select().from(companyContract).where(eq(companyContract.id, id))
    expect(row?.signerCustomerId).toBe(kept.id)
  })
})

describe('a new draft order after signing', () => {
  it('starts with the signed terms and prices, and leaves shop prices alone', async () => {
    const s = await seed('contracts-terms')
    const ask = { customerId: s.priyaId, variantIds: [s.blackId, s.whiteId] }
    const { token } = await sent(s)
    expect(await s.run((ctx) => contractDraftTerms(ctx, ask, NOW))).toBeNull()
    await sign(s, token)
    const added = one(
      await owner
        .insert(variant)
        .values({ storeId: s.storeId, productId: s.padId, title: 'Red', pricePaise: 50_000 })
        .returning(),
    )
    await owner.update(variant).set({ pricePaise: 200_000 }).where(eq(variant.id, s.blackId))
    const terms = await s.run((ctx) =>
      contractDraftTerms(ctx, { ...ask, variantIds: [...ask.variantIds, added.id] }, NOW),
    )
    expect(terms).toMatchObject({ paymentTerms: 'net_30', priceListName: 'Trade price list' })
    expect(terms?.prices).toEqual([
      { variantId: s.blackId, pricePaise: 90_000 },
      { variantId: s.whiteId, pricePaise: 75_000 },
      { variantId: added.id, pricePaise: 45_000 },
    ])
    const [black] = await owner.select().from(variant).where(eq(variant.id, s.blackId))
    expect(black?.pricePaise).toBe(200_000)
  })

  it('counts only a contract that has started and not ended, the latest signed first', async () => {
    const s = await seed('contracts-in-force')
    const old = await sent(s, { name: 'Old', endsOn: '2026-12-25' })
    await sign(s, old.token)
    const next = await sent(s, { name: 'Next', startsOn: '2026-12-22', endsOn: null })
    await sign(s, next.token, {}, day(1))
    const name = async (n: number) =>
      (await s.run((ctx) => contractInForce(ctx, s.companyId, day(n))))?.name
    expect(await name(1)).toBe('Old')
    expect(await name(3)).toBe('Next')
    expect(await name(400)).toBe('Next')
  })
})
