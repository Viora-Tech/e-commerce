/** SOURCE OF TRUTH: after a contract is signed — WHAT: the team's email and browser push when a company signs or asks for a change (who gets it, what it says), that the switch keeps other preferences, and what erasing the signer keeps and removes / WHY: the owner's three decisions of 20 Dec 2026 */
import {
  authSchema,
  company,
  companyContract,
  companyContractEvent,
  companyContractSigner,
  createDb,
  customer,
  notification,
  outboxEvent,
  store,
  storeMember,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { NotificationChannel } from '@commerce/notifications'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { parseMemberAlertPrefs } from '../member-account/alert-prefs'
import { listRoles, saveRole, seedSystemRoles, upsertMember } from '../permissions/service'
import { anonymiseCustomer } from '../privacy/anonymise'
import { pushMessageForRow } from '../push/messages'
import type { ContractSignInput } from './client'
import { saveContract, sendContract, setContractSigner } from './service'
import { contractsOn, setContractsOn } from './settings'
import { askContractChange, contractForToken, signContract } from './signing'
import { deliverContractAlertRow } from './staff-alert'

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
const SECRET = 'test-settings-secret'
const FROM = { ip: '203.0.113.9', userAgent: 'Test Phone' }
const signature: ContractSignInput['signature'] = [
  [
    [10, 100],
    [120, 40],
    [240, 150],
  ],
]

/** A store with contracts on: its owner, one who turned the alert off, one who may not see customers. */
async function seed() {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'w', name: 'Waimers', preferences: { currencyNote: 'keep me' } })
    .returning()
  const storeId = s?.id as string
  const users = ['u-owner', 'u-quiet', 'u-content']
  await owner
    .insert(authSchema.user)
    .values(users.map((id) => ({ id, name: id, email: `${id}@example.com` })))
  await withStore(owner, storeId, async (tx) => {
    await seedSystemRoles(tx, storeId)
    const roles = await listRoles(tx, storeId)
    const ownerRole = roles.find((r) => r.slug === 'owner')?.id as string
    const staffRole = roles.find((r) => r.slug === 'staff')?.id as string
    const content = await saveRole(tx, { storeId, name: 'Content only', permissions: [] })
    await upsertMember(tx, { storeId, userId: 'u-owner', roleId: ownerRole })
    await upsertMember(tx, { storeId, userId: 'u-quiet', roleId: staffRole })
    await upsertMember(tx, { storeId, userId: 'u-content', roleId: content })
    const on = parseMemberAlertPrefs(null, true)
    const prefs = {
      'u-quiet': { ...on, contractUpdate: { email: false, whatsapp: false, push: true } },
      'u-content': on,
    }
    for (const [userId, notificationPrefs] of Object.entries(prefs)) {
      await tx
        .update(storeMember)
        .set({ notificationPrefs })
        .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
    }
  })
  const [acme] = await owner
    .insert(company)
    .values({ storeId, name: 'Example\nTraders' })
    .returning()
  const companyId = acme?.id as string
  const [priya] = await owner
    .insert(customer)
    .values({ storeId, email: 'Priya@example.test', name: 'Priya Nair', companyId })
    .returning()
  const customerId = priya?.id as string
  const run = <T>(fn: (ctx: StoreContext) => Promise<T>) =>
    withStore(app, storeId, (tx) => fn({ tx, storeId }))
  await run((ctx) => setContractsOn(ctx, true))
  const send = () =>
    run(async (ctx) => {
      const { id } = await saveContract(
        ctx,
        {
          companyId,
          name: 'Supply agreement',
          body: '1. Supply\n{store} supplies {company}.',
          paymentTerms: 'net_30',
          startsOn: '2026-12-20',
          signerCustomerId: customerId,
        },
        null,
      )
      return sendContract(ctx, id, null, NOW)
    })
  const sign = (token: string) =>
    run(async (ctx) => {
      const shown = (await contractForToken(ctx, token, NOW))?.sha256 as string
      return signContract(
        ctx,
        token,
        { name: 'Priya Nair', signature, agreed: true, shown },
        FROM,
        NOW,
      )
    })
  return { storeId, companyId, customerId, run, send, sign }
}

function fakeEmail() {
  const sent: { to: string; subject: string; text: string; html: string }[] = []
  const channel = {
    id: 'email',
    label: 'Email',
    requires: 'email',
    send: async () => ({ ok: true, providerRef: null }),
    async sendMarketing(m: { to: { email: string }; subject: string; text: string; html: string }) {
      sent.push({ to: m.to.email, subject: m.subject, text: m.text, html: m.html })
      return { ok: true, providerRef: 'r1' }
    },
  } as unknown as NotificationChannel
  return { sent, channels: [channel] }
}

const contractRows = async () =>
  (await owner.select().from(outboxEvent)).filter((r) => r.type.startsWith('contract.'))

describe('the switch', () => {
  it('turns contracts on and off and leaves the other preferences alone', async () => {
    const s = await seed()
    expect(await s.run(contractsOn)).toBe(true)
    await s.run((ctx) => setContractsOn(ctx, false))
    expect(await s.run(contractsOn)).toBe(false)
    const [row] = await owner.select({ p: store.preferences }).from(store)
    expect(row?.p).toMatchObject({ currencyNote: 'keep me', contracts: { enabled: false } })
  })
})

describe('telling the team', () => {
  it('emails members who may see customers and kept it on, once, when a contract is signed', async () => {
    const s = await seed()
    const { id, token } = await s.send()
    await s.sign(token)
    await s.sign(token)
    const rows = await contractRows()
    expect(rows.map((r) => r.type)).toEqual(['contract.signed'])
    const outboxId = rows[0]?.id as string

    const { sent, channels } = fakeEmail()
    const deps = { settingsSecret: SECRET, adminUrl: 'https://admin.example.com/', channels }
    expect(await deliverContractAlertRow(app, { storeId: s.storeId, outboxId }, deps)).toBe(true)
    const url = `/customers/companies/${s.companyId}/contracts/${id}`
    expect(sent.map((m) => m.to)).toEqual(['u-owner@example.com'])
    expect(sent[0]).toMatchObject({ subject: 'Example Traders signed a contract' })
    expect(sent[0]?.text).toContain('Signed by Priya Nair: Supply agreement')
    expect(sent[0]?.text).toContain(`https://admin.example.com${url}`)
    expect(await owner.select({ to: notification.to }).from(notification)).toEqual([
      { to: 'u-owner@example.com' },
    ])

    const push = await s.run((ctx) => pushMessageForRow(ctx.tx, outboxId))
    expect(push).toMatchObject({
      alert: 'contractUpdate',
      title: 'Example Traders signed a contract',
      url,
      audience: { kind: 'role' },
    })
  })

  it('passes on what the company wants changed, as plain text', async () => {
    const s = await seed()
    const { token } = await s.send()
    await s.run((ctx) => askContractChange(ctx, token, '<b>45 days</b>\nplease', NOW))
    const outboxId = (await contractRows())[0]?.id as string
    const { sent, channels } = fakeEmail()
    await deliverContractAlertRow(
      app,
      { storeId: s.storeId, outboxId },
      { settingsSecret: SECRET, adminUrl: 'https://admin.example.com', channels },
    )
    expect(sent[0]?.subject).toBe('Example Traders asked for a change to a contract')
    expect(sent[0]?.text).toContain('<b>45 days</b>')
    expect(sent[0]?.html).not.toContain('<b>')
    const push = await s.run((ctx) => pushMessageForRow(ctx.tx, outboxId))
    expect(push?.body).toBe('Supply agreement: <b>45 days</b> please')
  })

  it('leaves every other event alone', async () => {
    const s = await seed()
    const [row] = await owner
      .insert(outboxEvent)
      .values({ storeId: s.storeId, type: 'order.placed', payload: {} })
      .returning()
    const { sent, channels } = fakeEmail()
    const job = { storeId: s.storeId, outboxId: row?.id as string }
    const deps = { settingsSecret: SECRET, adminUrl: '', channels }
    expect(await deliverContractAlertRow(app, job, deps)).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('erasing the person who signs', () => {
  it('keeps a signed contract without contact details and takes back one not signed', async () => {
    const s = await seed()
    const signed = await s.send()
    await s.sign(signed.token)
    const open = await s.send()
    await s.run(async (ctx) => {
      await askContractChange(ctx, open.token, 'call me on 98765', NOW)
      await setContractSigner(ctx, {
        companyId: s.companyId,
        customerId: s.customerId,
        signs: true,
      })
      // Erasure does not depend on the switch.
      await setContractsOn(ctx, false)
    })
    const before = await owner
      .select()
      .from(companyContract)
      .where(eq(companyContract.id, signed.id))

    const result = await s.run((ctx) =>
      anonymiseCustomer(ctx, {
        customerId: s.customerId,
        actor: { type: 'staff', id: 'u-owner', label: 'Owner' },
        now: NOW,
      }),
    )
    expect(result.contractsKept).toBe(1)

    const [kept] = await owner
      .select()
      .from(companyContract)
      .where(eq(companyContract.id, signed.id))
    expect(kept).toEqual({
      ...before[0],
      sentToEmail: null,
      signedIp: null,
      signedUserAgent: null,
    })
    expect(kept).toMatchObject({ signedName: 'Priya Nair', signature })

    const [back] = await owner.select().from(companyContract).where(eq(companyContract.id, open.id))
    expect(back).toMatchObject({
      status: 'draft',
      tokenHash: null,
      snapshot: null,
      sentToEmail: null,
      signerCustomerId: null,
    })
    const messages = (await owner.select().from(companyContractEvent)).flatMap(
      (e) => e.message ?? [],
    )
    expect(messages).toEqual(['Erased'])
    expect(await owner.select().from(companyContractSigner)).toEqual([])
    await s.run((ctx) => setContractsOn(ctx, true))
    expect(await s.run((ctx) => contractForToken(ctx, open.token, NOW))).toBeNull()
  })
})
