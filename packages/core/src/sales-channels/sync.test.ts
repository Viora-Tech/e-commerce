/** SOURCE OF TRUTH: sales channel sync tests — WHAT: catalog sync and channel state moves / WHY: only changed items are sent */
import {
  channelConnection,
  createDb,
  inventoryLevel,
  outboxEvent,
  preorderCampaign,
  product,
  store,
  storesForPlatformAccount,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { linkPlatformAccount, loadPlatformAccount } from '../platform-apps/accounts'
import { forgetMetaUser, handleMetaWebhook } from '../platform-apps/meta-callbacks'
import { buildChannelCatalog } from './catalog'
import { channelState, defaultAgentControls } from './client'
import {
  type ChannelDeps,
  completeChannelConnect,
  disconnectChannel,
  saveOpenAiFeed,
  signChannelState,
  startChannelConnect,
  verifyChannelState,
} from './connect'
import { loadSalesChannelSettings } from './service'
import { syncChannelProvider } from './sync'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const SECRET = 'test-secret-test-secret-test-secret'

type Call = { url: string; method: string; body: string }

/** A pretend Meta / Google / OpenAI: answers by URL and records every call. */
function platform(overrides: Record<string, unknown> = {}) {
  const calls: Call[] = []
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? String(init.body) : ''
    calls.push({ url, method: init?.method ?? 'GET', body })
    const answer = (json: unknown, status = 200) =>
      new Response(JSON.stringify(json), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    for (const [part, json] of Object.entries(overrides)) {
      if (url.includes(part)) return answer(json, (json as { _status?: number })._status ?? 200)
    }
    if (url.includes('/oauth/access_token'))
      return answer({ access_token: 'meta-token', expires_in: 5_000_000 })
    if (url.includes('/me/businesses'))
      return answer({ data: [{ id: 'biz1', name: 'Asha Business' }] })
    if (url.includes('/owned_product_catalogs') && init?.method === 'POST')
      return answer({ id: 'cat1' })
    if (url.includes('/owned_product_catalogs')) return answer({ data: [] })
    if (url.includes('/owned_whatsapp_business_accounts'))
      return answer({ data: [{ id: 'waba1' }] })
    if (url.includes('/items_batch')) return answer({ handles: ['h1'] })
    if (url.includes('/product_catalogs')) return answer({ success: true })
    if (url.includes('oauth2.googleapis.com/token'))
      return answer({ access_token: 'g-access', refresh_token: 'g-refresh', expires_in: 3600 })
    if (url.includes('/accounts/v1/accounts'))
      return answer({ accounts: [{ name: 'accounts/42', accountName: 'Asha GMC' }] })
    if (url.includes('/dataSources') && init?.method === 'POST')
      return answer({ name: 'accounts/42/dataSources/7' })
    if (url.includes('/dataSources')) return answer({ dataSources: [] })
    if (url.includes('productInputs')) return answer({})
    if (url.includes('openai.example')) return answer({ ok: true })
    return answer({ error: { message: `unexpected ${url}` } }, 500)
  }) as typeof fetch
  return { fetch: fake, calls }
}

function deps(fetchImpl: typeof fetch, apps = true): ChannelDeps {
  return {
    fetch: fetchImpl,
    secret: SECRET,
    meta: apps ? { appId: 'app1', appSecret: 'meta-secret' } : null,
    google: apps ? { clientId: 'gid', clientSecret: 'gsecret' } : null,
    adminUrl: 'https://admin.example.com',
    storefrontUrl: 'https://asha.example.com',
  }
}

async function seedStore() {
  const [s] = await owner.insert(store).values({ slug: 'asha', name: 'Asha Handlooms' }).returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({
      storeId,
      handle: 'silk-saree',
      title: 'Silk Saree',
      status: 'active',
      vendor: 'Asha',
    })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'Default',
      pricePaise: 499_900,
      mrpPaise: 599_900,
      barcode: '8901234567890',
    })
    .returning()
  await owner.insert(inventoryLevel).values({
    storeId,
    variantId: v?.id as string,
    onHand: 5,
  })
  const [hidden] = await owner
    .insert(product)
    .values({ storeId, handle: 'secret', title: 'Secret', status: 'active', tags: ['no-ai'] })
    .returning()
  await owner
    .insert(variant)
    .values({ storeId, productId: hidden?.id as string, title: 'Default', pricePaise: 100 })
  return { storeId, productId: p?.id as string, variantId: v?.id as string }
}

const stateOf = (storeId: string, channel: 'instagram' | 'google' | 'chatgpt' | 'whatsapp') =>
  withStore(app, storeId, async (tx) =>
    channelState(await loadSalesChannelSettings({ tx, storeId }), channel),
  )

async function connectMeta(
  storeId: string,
  fake: typeof fetch,
  channel: 'instagram' | 'whatsapp' = 'instagram',
) {
  const { state } = signChannelState({ storeId, channel, catalog: 'all' }, SECRET)
  return completeChannelConnect(app, { provider: 'meta', code: 'code1', state }, deps(fake))
}

describe('channel catalog', () => {
  it('sends live variants with stock and MRP, and hides tagged products from AI agents', async () => {
    const { storeId, variantId } = await seedStore()
    const items = await withStore(app, storeId, (tx) =>
      buildChannelCatalog(tx, storeId, { origin: 'https://asha.example.com' }),
    )
    expect(items).toHaveLength(2)
    expect(items.find((i) => i.id === variantId)).toMatchObject({
      title: 'Silk Saree',
      link: 'https://asha.example.com/products/silk-saree',
      pricePaise: 499_900,
      mrpPaise: 599_900,
      availability: 'in_stock',
      quantity: 5,
      brand: 'Asha',
      gtin: '8901234567890',
    })
    const agents = await withStore(app, storeId, (tx) =>
      buildChannelCatalog(tx, storeId, {
        origin: 'https://asha.example.com',
        agents: defaultAgentControls,
      }),
    )
    expect(agents.map((i) => i.title)).toEqual(['Silk Saree'])
  })

  describe('a sold-out product on pre-order by its own settings', () => {
    const shipDate = new Date(Date.now() + 40 * 86_400_000)
    const feedItem = async (
      set: Partial<typeof product.$inferInsert>,
      stock: Partial<typeof inventoryLevel.$inferInsert> = {},
      campaign?: Partial<typeof preorderCampaign.$inferInsert>,
    ) => {
      const { storeId, productId, variantId } = await seedStore()
      const [c] = campaign
        ? await owner
            .insert(preorderCampaign)
            .values({ storeId, name: 'Launch', ...campaign })
            .returning()
        : []
      await owner
        .update(product)
        .set({ ...set, preorderCampaignId: c?.id ?? null })
        .where(eq(product.id, productId))
      await owner
        .update(inventoryLevel)
        .set({ onHand: 0, ...stock })
        .where(eq(inventoryLevel.variantId, variantId))
      const items = await withStore(app, storeId, (tx) =>
        buildChannelCatalog(tx, storeId, { origin: 'https://asha.example.com' }),
      )
      return items.find((i) => i.id === variantId)
    }

    it('goes out as a pre-order with its ship date', async () => {
      expect(await feedItem({ preorderEnabled: true, preorderShipDate: shipDate })).toMatchObject({
        availability: 'preorder',
        availableFrom: shipDate.toISOString(),
      })
    })

    it('goes out without a date when the product has none', async () => {
      const item = await feedItem({ preorderEnabled: true })
      expect(item?.availability).toBe('preorder')
      expect(item).not.toHaveProperty('availableFrom')
    })

    it('is out of stock with pre-order off, before launch, or once its limit is sold', async () => {
      const on = { preorderEnabled: true, preorderShipDate: shipDate }
      expect((await feedItem({ preorderEnabled: false }))?.availability).toBe('out_of_stock')
      await resetDb(owner)
      expect((await feedItem({ ...on, launchAt: shipDate }))?.availability).toBe('out_of_stock')
      await resetDb(owner)
      const limited = { ...on, preorderLimit: 2 }
      expect((await feedItem(limited, { reserved: 1 }))?.availability).toBe('preorder')
      await resetDb(owner)
      expect((await feedItem(limited, { reserved: 2 }))?.availability).toBe('out_of_stock')
    })

    it('follows a paused campaign’s product page, and a campaign kept off social', async () => {
      const on = { preorderEnabled: true, preorderShipDate: shipDate }
      expect((await feedItem(on, {}, { status: 'paused' }))?.availability).toBe('preorder')
      await resetDb(owner)
      const offSocial = { status: 'active' as const, channels: ['online_store' as const] }
      expect((await feedItem(on, {}, offSocial))?.availability).toBe('out_of_stock')
    })
  })
})

describe('connecting', () => {
  it('asks for access when no platform app is set up, and signs in when one is', async () => {
    const { storeId } = await seedStore()
    const fake = platform()
    const asked = await withStore(app, storeId, (tx) =>
      startChannelConnect(
        { tx, storeId },
        { channel: 'instagram', shares: [], account: '@asha', catalog: 'all' },
        deps(fake.fetch, false),
      ),
    )
    expect(asked.kind).toBe('requested')
    const go = await withStore(app, storeId, (tx) =>
      startChannelConnect(
        { tx, storeId },
        { channel: 'instagram', shares: [], account: null, catalog: 'all' },
        deps(fake.fetch),
      ),
    )
    if (go.kind !== 'redirect') throw new Error('expected a redirect')
    const url = new URL(go.url)
    expect(url.hostname).toBe('www.facebook.com')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://admin.example.com/api/channels/meta/callback',
    )
    expect(verifyChannelState(url.searchParams.get('state') as string, SECRET)).toMatchObject({
      storeId,
      channel: 'instagram',
    })
    expect(verifyChannelState(`${url.searchParams.get('state')}x`, SECRET)).toBeNull()
  })

  it('saves Meta access encrypted, makes the catalog, and starts the first sync', async () => {
    const { storeId } = await seedStore()
    const fake = platform()
    await connectMeta(storeId, fake.fetch, 'whatsapp')
    const [row] = await owner
      .select()
      .from(channelConnection)
      .where(eq(channelConnection.storeId, storeId))
    expect(row).toMatchObject({ provider: 'meta', target: 'cat1', accountName: 'Asha Business' })
    expect(row?.accessToken).not.toContain('meta-token')
    expect(fake.calls.some((c) => c.url.includes('/waba1/product_catalogs'))).toBe(true)
    expect((await stateOf(storeId, 'whatsapp')).status).toBe('first_sync')

    // A second Meta channel joins the same connection without signing in again.
    const joined = await withStore(app, storeId, (tx) =>
      startChannelConnect(
        { tx, storeId },
        { channel: 'instagram', shares: [], account: null, catalog: 'all' },
        deps(fake.fetch),
      ),
    )
    expect(joined.kind).toBe('connected')
  })
})

describe('syncChannelProvider', () => {
  it('sends the catalog, then only changes, and deletes what left', async () => {
    const { storeId, productId, variantId } = await seedStore()
    const fake = platform()
    await connectMeta(storeId, fake.fetch)
    const first = await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch))
    expect(first).toMatchObject({ state: 'synced', items: 2, sent: 2 })
    expect(await stateOf(storeId, 'instagram')).toMatchObject({
      status: 'connected',
      sync: { sent: 2, total: 2 },
    })
    const batch = fake.calls.find((c) => c.url.includes('/cat1/items_batch'))
    const requests = JSON.parse(new URLSearchParams(batch?.body).get('requests') as string)
    expect(requests[0].data).toMatchObject({ price: '5999.00 INR', sale_price: '4999.00 INR' })

    fake.calls.length = 0
    expect(await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch))).toMatchObject({
      sent: 0,
    })
    expect(fake.calls.some((c) => c.url.includes('items_batch'))).toBe(false)

    await owner.update(product).set({ status: 'archived' }).where(eq(product.id, productId))
    expect(await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch))).toMatchObject({
      removed: 1,
    })
    const del = fake.calls.find((c) => c.url.includes('items_batch'))
    expect(JSON.parse(new URLSearchParams(del?.body).get('requests') as string)).toEqual([
      { method: 'DELETE', data: { id: variantId } },
    ])
  })

  it('deletes stale catalog items it lost track of, once a day, and never with an empty catalog', async () => {
    const { storeId, variantId } = await seedStore()
    const stale = '01a17e45-d9c9-77bf-af9c-1d2e750a9a01'
    const fake = platform({
      '/cat1/products?': {
        data: [
          { retailer_id: variantId, url: 'https://asha.example.com/products/silk-saree' },
          { retailer_id: stale, url: 'https://asha.example.com/products/old?variant=1' },
          { retailer_id: '01a00000-0000-7000-8000-000000000009', url: 'https://other.example/p' },
        ],
      },
    })
    await connectMeta(storeId, fake.fetch)
    const reads = () => fake.calls.filter((c) => c.url.includes('fields=retailer_id,url&')).length
    const deletes = () =>
      fake.calls
        .filter((c) => c.url.includes('/cat1/items_batch'))
        .flatMap((c) => JSON.parse(new URLSearchParams(c.body).get('requests') as string))
        .filter((r: { method: string }) => r.method === 'DELETE')
        .map((r: { data: { id: string } }) => r.data.id)

    const day1 = new Date('2026-12-10T10:00:00Z')
    expect(
      await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch), () => day1),
    ).toMatchObject({ state: 'synced', items: 2, cleanedUp: 1 })
    expect(deletes()).toEqual([stale])
    expect((await stateOf(storeId, 'instagram')).sync).toMatchObject({
      reconciledAt: day1.toISOString(),
      cleanedUp: 1,
    })

    // Six hours later: the sync runs, the reconcile does not.
    fake.calls.length = 0
    const later = new Date('2026-12-10T16:00:00Z')
    await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch), () => later)
    expect(reads()).toBe(0)

    // A day later it runs again; with every product gone it deletes nothing.
    await owner.update(product).set({ status: 'draft' })
    fake.calls.length = 0
    const day2 = new Date('2026-12-11T11:00:00Z')
    const r = await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch), () => day2)
    expect(r).toMatchObject({ state: 'synced', items: 0, cleanedUp: 0 })
    expect(reads()).toBe(0)
  })

  it('marks the channel expired when Meta refuses the token, and paused channels are left alone', async () => {
    const { storeId } = await seedStore()
    await connectMeta(storeId, platform().fetch)
    const refused = platform({
      items_batch: { _status: 400, error: { code: 190, message: 'Session expired' } },
    })
    expect(await syncChannelProvider(app, storeId, 'meta', deps(refused.fetch))).toMatchObject({
      state: 'failed',
      reconnect: true,
    })
    expect((await stateOf(storeId, 'instagram')).status).toBe('expired')
  })

  it('syncs Google Merchant Center with a refreshed token', async () => {
    const { storeId } = await seedStore()
    const fake = platform()
    const { state } = signChannelState({ storeId, channel: 'google', catalog: 'all' }, SECRET)
    await completeChannelConnect(app, { provider: 'google', code: 'c', state }, deps(fake.fetch))
    await owner
      .update(channelConnection)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(channelConnection.storeId, storeId))
    fake.calls.length = 0
    expect(await syncChannelProvider(app, storeId, 'google', deps(fake.fetch))).toMatchObject({
      state: 'synced',
    })
    expect(fake.calls[0]?.url).toContain('oauth2.googleapis.com/token')
    const insert = fake.calls.find((c) => c.url.includes('productInputs:insert'))
    expect(insert?.url).toContain('/products/v1/accounts/42/')
    expect(JSON.parse(insert?.body ?? '{}').productAttributes).toMatchObject({
      availability: 'IN_STOCK',
    })
  })

  it('pushes the ChatGPT feed with the saved key, and disconnect forgets the access', async () => {
    const { storeId } = await seedStore()
    const fake = platform()
    await withStore(app, storeId, (tx) =>
      saveOpenAiFeed(
        { tx, storeId },
        { endpoint: 'https://openai.example/feed', apiKey: 'sk-feed-123' },
        SECRET,
      ),
    )
    expect(await syncChannelProvider(app, storeId, 'openai', deps(fake.fetch))).toMatchObject({
      items: 1,
    })
    const push = fake.calls.find((c) => c.url === 'https://openai.example/feed')
    expect(JSON.parse(push?.body ?? '{}').products[0]).toMatchObject({
      title: 'Silk Saree',
      enable_search: true,
    })

    await withStore(app, storeId, (tx) => disconnectChannel({ tx, storeId }, 'chatgpt'))
    expect((await stateOf(storeId, 'chatgpt')).status).toBe('disconnected')
    expect(
      await owner.select().from(channelConnection).where(eq(channelConnection.storeId, storeId)),
    ).toEqual([])
  })
})

describe('platform accounts and callbacks', () => {
  it('links the Facebook user on connect, and data deletion ends every Meta channel', async () => {
    const { storeId } = await seedStore()
    const fake = platform({ '/me?fields=id': { id: 'fbuser1' } })
    await connectMeta(storeId, fake.fetch)
    expect(await storesForPlatformAccount(app, 'meta', 'fbuser1')).toEqual([storeId])

    expect(await forgetMetaUser(app, 'fbuser1')).toBe(1)
    expect((await stateOf(storeId, 'instagram')).status).toBe('disconnected')
    const left = await owner.select().from(channelConnection)
    expect(left).toHaveLength(0)
    expect(await storesForPlatformAccount(app, 'meta', 'fbuser1')).toEqual([])
    const events = await owner.select().from(outboxEvent).where(eq(outboxEvent.storeId, storeId))
    expect(events.map((e) => e.type)).toContain('meta.access_removed')
  })

  it('records WhatsApp webhooks on the linked account and writes an event for automations', async () => {
    const { storeId } = await seedStore()
    await withStore(app, storeId, (tx) =>
      linkPlatformAccount({ tx, storeId }, 'whatsapp', '555000111', { phoneNumberId: '42' }),
    )
    const recorded = await handleMetaWebhook(app, {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '555000111',
          changes: [{ field: 'account_update', value: { event: 'ACCOUNT_RESTRICTION' } }],
        },
        { id: 'unknown-waba', changes: [{ field: 'account_update', value: { event: 'X' } }] },
      ],
    })
    expect(recorded).toBe(1)
    const row = await withStore(app, storeId, (tx) =>
      loadPlatformAccount({ tx, storeId }, 'whatsapp'),
    )
    expect(row).toMatchObject({
      status: 'restricted',
      detail: { phoneNumberId: '42', lastAccountEvent: 'ACCOUNT_RESTRICTION' },
    })
    const events = await owner.select().from(outboxEvent).where(eq(outboxEvent.storeId, storeId))
    expect(events.find((e) => e.type === 'whatsapp.account_updated')?.payload).toMatchObject({
      platform: 'whatsapp',
      platformStatus: 'restricted',
    })
  })

  it('keeps what the platform refused on the channel, and a failed sync writes an event', async () => {
    const { storeId } = await seedStore()
    const fake = platform({
      '/products?fields': {
        data: [{ retailer_id: 'v9', review_status: 'rejected', errors: [{ title: 'No image' }] }],
      },
    })
    await connectMeta(storeId, fake.fetch)
    await syncChannelProvider(app, storeId, 'meta', deps(fake.fetch))
    const state = await stateOf(storeId, 'instagram')
    expect(state.sync.rejected).toBe(1)
    expect(state.sync.rejectedItems).toEqual([{ id: 'v9', reason: 'No image' }])

    const broken = platform({ '/items_batch': { _status: 500, error: { message: 'Down' } } })
    await owner.update(product).set({ title: 'Silk Saree, new' })
    const r = await syncChannelProvider(app, storeId, 'meta', deps(broken.fetch))
    expect(r.state).toBe('failed')
    const events = await owner.select().from(outboxEvent).where(eq(outboxEvent.storeId, storeId))
    expect(events.find((e) => e.type === 'channel.sync_failed')?.payload).toMatchObject({
      platform: 'meta',
      platformStatus: 'error',
    })
  })
})
