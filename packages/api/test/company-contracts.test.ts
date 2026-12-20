/** SOURCE OF TRUTH: `companyContracts.*` — WHAT: nothing is there while the store has contracts off, each permission guards its actions, sending emails a working link once through a fake channel and rolls back when the email fails, a signed contract keeps its company, and the signed PDF / WHY: the admin, the MCP and the assistant all come through here */
import { createMerchantAuth } from '@commerce/auth'
import {
  contractForToken,
  permissions,
  type StoreContext,
  saveContract,
  signContract,
} from '@commerce/core'
import {
  authSchema,
  catalog,
  company,
  companyContract,
  createDb,
  customer,
  notification,
  role,
  rolePermission,
  store,
  storeMember,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { NotificationChannel } from '@commerce/notifications'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'
import { sendContractEmail } from '../src/services/company-contract.service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sentCodes: { otp: string }[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sentCodes.push(m)
  },
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

async function setup(opts: { on?: boolean } = {}) {
  await auth.api.sendVerificationOTP({ body: { email: 'a@example.com', type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email: 'a@example.com', otp: sentCodes.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: 'w', slug: 'w' } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'w',
      name: 'Waimers',
      organizationId: org?.id as string,
      ...(opts.on === false ? {} : { preferences: { contracts: { enabled: true } } }),
    })
    .returning()
  const storeId = s?.id as string
  const [co] = await owner.insert(company).values({ storeId, name: 'Example Traders' }).returning()
  const companyId = co?.id as string
  const [priya] = await owner
    .insert(customer)
    .values({ storeId, companyId, name: 'Priya Nair', email: 'priya@example.test' })
    .returning()
  const [list] = await owner.insert(catalog).values({ storeId, name: 'Trade' }).returning()
  const ctx = {
    db: app,
    auth,
    headers,
    notifications: { add: async () => undefined },
  } as ApiContext
  const contract = {
    companyId,
    name: 'Supply agreement',
    body: '{store} supplies {company}.',
    catalogId: list?.id as string,
    paymentTerms: 'net_30' as const,
    startsOn: '2026-12-01',
    signerCustomerId: priya?.id as string,
  }
  return { ctx, storeId, companyId, priyaId: priya?.id as string, contract }
}
type Setup = Awaited<ReturnType<typeof setup>>

/** Makes the signed-in member a role with only these permissions. */
async function only(s: Setup, perms: string[]) {
  const [r] = await owner
    .insert(role)
    .values({ storeId: s.storeId, slug: 'limited', name: 'Limited' })
    .returning()
  if (perms.length > 0) {
    await owner
      .insert(rolePermission)
      .values(perms.map((p) => ({ storeId: s.storeId, roleId: r?.id as string, permission: p })))
  }
  const [m] = await owner.update(authSchema.member).set({ role: 'member' }).returning()
  await owner.delete(storeMember).where(eq(storeMember.storeId, s.storeId))
  await owner.insert(storeMember).values({
    storeId: s.storeId,
    userId: m?.userId as string,
    roleId: r?.id as string,
  })
}

type Mail = Parameters<NotificationChannel['send']>[0]
function fakeEmail(ok = true) {
  const mails: Mail[] = []
  const channel = {
    id: 'email-fake',
    requires: 'email',
    send: async (m: Mail) => {
      mails.push(m)
      return ok ? { ok: true, providerRef: 'x' } : { ok: false, error: 'mailbox full' }
    },
  } as unknown as NotificationChannel
  return { mails, channel }
}

const inStore = <T>(s: Setup, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, s.storeId, (tx) => fn({ tx, storeId: s.storeId }))

async function sendOne(s: Setup, mail = fakeEmail()) {
  const { id } = await call(
    appRouter.companyContracts.save,
    { contract: s.contract },
    { context: s.ctx },
  )
  await inStore(s, (ctx) =>
    sendContractEmail(
      ctx,
      { id, actor: 'a@example.com' },
      { settingsSecret: 'x', storefrontUrl: 'http://localhost:3100', channels: [mail.channel] },
    ),
  )
  const url = mail.mails[0]?.data.links?.[0]?.url ?? ''
  return { id, url, token: url.split('/').at(-1) as string, mail }
}

const sign = (s: Setup, token: string) =>
  inStore(s, async (ctx) => {
    const open = await contractForToken(ctx, token)
    return signContract(
      ctx,
      token,
      {
        name: 'Priya Nair',
        signature: [
          [
            [0, 0],
            [200, 100],
          ],
        ],
        agreed: true,
        shown: open?.sha256 as string,
      },
      { ip: '203.0.113.9', userAgent: 'Phone' },
    )
  })

describe('companyContracts', () => {
  it('is not there while the store has contracts off, and the company page is as before', async () => {
    const s = await setup({ on: false })
    const at = { context: s.ctx }
    const id = s.companyId
    expect(await call(appRouter.companyContracts.overview, { companyId: id }, at)).toBeNull()
    expect(await call(appRouter.companyContracts.options, { companyId: id }, at)).toBeNull()
    expect(await call(appRouter.companyContracts.get, { id }, at)).toBeNull()
    expect(
      await call(
        appRouter.companyContracts.draftTerms,
        { customerId: s.priyaId, variantIds: [] },
        at,
      ),
    ).toBeNull()
    for (const go of [
      () => call(appRouter.companyContracts.save, { contract: s.contract }, at),
      () => call(appRouter.companyContracts.preview, s.contract, at),
      () => call(appRouter.companyContracts.send, { id }, at),
      () => call(appRouter.companyContracts.delete, { id }, at),
    ]) {
      await expect(go()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
    expect(await call(appRouter.companies.delete, { id }, at)).toEqual({ deleted: true })
  })

  it('asks for the right permission', async () => {
    const s = await setup()
    const { id } = await sendOne(s)
    const at = { context: s.ctx }
    await only(s, [permissions.CUSTOMERS_READ])
    expect(
      (await call(appRouter.companyContracts.overview, { companyId: s.companyId }, at))?.contracts,
    ).toHaveLength(1)
    for (const go of [
      () => call(appRouter.companyContracts.save, { contract: s.contract }, at),
      () => call(appRouter.companyContracts.send, { id }, at),
      () => call(appRouter.companyContracts.cancelLink, { id }, at),
      () => call(appRouter.companyContracts.delete, { id }, at),
      () =>
        call(
          appRouter.companyContracts.setSigner,
          { companyId: s.companyId, customerId: s.priyaId, signs: true },
          at,
        ),
      () =>
        call(appRouter.companyContracts.draftTerms, { customerId: s.priyaId, variantIds: [] }, at),
    ]) {
      await expect(go()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('refuses a member with no customer permission', async () => {
    const s = await setup()
    await only(s, [permissions.PRODUCTS_READ])
    await expect(
      call(appRouter.companyContracts.overview, { companyId: s.companyId }, { context: s.ctx }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('emails the contact a link that opens the contract, and keeps the link nowhere', async () => {
    const s = await setup()
    const { url, token, mail, id } = await sendOne(s)
    expect(mail.mails).toHaveLength(1)
    expect(mail.mails[0]).toMatchObject({
      to: { email: 'priya@example.test' },
      template: 'customer_message',
    })
    expect(mail.mails[0]?.data.custom?.message).toContain('Example Traders')
    expect(url).toMatch(/\/contract\/[A-Za-z0-9_-]{43}$/)
    expect(await inStore(s, (ctx) => contractForToken(ctx, token))).not.toBeNull()
    const rows = [
      await owner.select().from(companyContract),
      await owner.select().from(notification),
      await call(appRouter.companyContracts.get, { id }, { context: s.ctx }),
    ]
    expect(JSON.stringify(rows)).not.toContain(token)
  })

  it('stays a draft when the email could not be sent', async () => {
    const s = await setup()
    await expect(sendOne(s, fakeEmail(false))).rejects.toThrow('mailbox full')
    const [row] = await owner.select().from(companyContract)
    expect(row).toMatchObject({ status: 'draft', tokenHash: null, snapshot: null })
  })

  it('keeps a company with a signed contract, and gives its signed PDF', async () => {
    const s = await setup()
    const at = { context: s.ctx }
    const { id, token } = await sendOne(s)
    await expect(call(appRouter.companyContracts.pdf, { id }, at)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    await sign(s, token)
    await expect(call(appRouter.companies.delete, { id: s.companyId }, at)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'This company has a signed contract, so it cannot be deleted',
    })
    await expect(call(appRouter.companyContracts.delete, { id }, at)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    const pdf = await call(appRouter.companyContracts.pdf, { id }, at)
    expect(pdf.name).toBe('Supply-agreement-signed.pdf')
    expect(pdf.size).toBeGreaterThan(1_000)
    expect(
      await call(
        appRouter.companyContracts.draftTerms,
        { customerId: s.priyaId, variantIds: [] },
        at,
      ),
    ).toMatchObject({ paymentTerms: 'net_30', priceListName: 'Trade' })
  }, 30_000)

  it('shows nothing of another store', async () => {
    const s = await setup()
    const [b] = await owner
      .insert(store)
      .values({ slug: 'b', name: 'B', preferences: { contracts: { enabled: true } } })
      .returning()
    const storeId = b?.id as string
    const [theirs] = await owner.insert(company).values({ storeId, name: 'Theirs' }).returning()
    const made = await withStore(app, storeId, (tx) =>
      saveContract(
        { tx, storeId },
        {
          companyId: theirs?.id as string,
          name: 'Secret',
          body: 'x',
          paymentTerms: 'receipt',
          startsOn: '2026-12-01',
        },
        null,
      ),
    )
    const at = { context: s.ctx }
    expect(await call(appRouter.companyContracts.get, { id: made.id }, at)).toBeNull()
    await expect(
      call(appRouter.companyContracts.delete, { id: made.id }, at),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      call(
        appRouter.companyContracts.save,
        { contract: { ...s.contract, companyId: theirs?.id as string } },
        at,
      ),
    ).rejects.toThrow()
    const [still] = await owner
      .select()
      .from(companyContract)
      .where(eq(companyContract.id, made.id))
    expect(still?.name).toBe('Secret')
  })
})

describe('the switch on Customers › Companies', () => {
  it('turns contracts on and off, keeps what was written, and needs the settings permission', async () => {
    const s = await setup({ on: false })
    const opts = { context: s.ctx }
    const { settings, updateSettings, overview } = appRouter.companyContracts
    expect(await call(settings, undefined, opts)).toEqual({ enabled: false })
    await call(updateSettings, { enabled: true }, opts)
    expect(await call(settings, undefined, opts)).toEqual({ enabled: true })
    await inStore(s, (ctx) => saveContract(ctx, s.contract, null))

    await call(updateSettings, { enabled: false }, opts)
    expect(await owner.select().from(companyContract)).toHaveLength(1)
    await call(updateSettings, { enabled: true }, opts)
    const seen = await call(overview, { companyId: s.companyId }, opts)
    expect(JSON.stringify(seen)).toContain('Supply agreement')

    await only(s, [permissions.CUSTOMERS_READ, permissions.CUSTOMERS_WRITE])
    expect(await call(settings, undefined, opts)).toEqual({ enabled: true })
    await expect(call(updateSettings, { enabled: false }, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})
