/**
 * Runs one TS sweep exactly as apps/worker builds it, against DATABASE_URL (a parity copy of the
 * test database), and prints its result as JSON. Driven by tools/parity/run.py.
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce_test_wrs_ts bun ts-run.ts <sweep>
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createDb } from '../../../../packages/db/src/index.ts'

const name = process.argv[2]
const url = process.env.DATABASE_URL
if (!url?.includes('commerce_test_wrs')) throw new Error('parity copies only (commerce_test_wrs_*)')
const db = createDb(url, { max: 2 })

/**
 * Sweeps that make their own BullMQ queue (`createAppJobQueue(connection)`) use BullMQ's default
 * prefix `bull`. Both bullmq builds (cjs and esm) get their key prefix swapped for the test prefix,
 * so nothing reaches the real local queues; without a test prefix it throws.
 */
async function testPrefixForDefaultQueues() {
  const prefix = process.env.BULL_PREFIX ?? ''
  if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
  const main = Bun.resolveSync('bullmq', join(import.meta.dir, '../../../../packages/queue'))
  const root = main.replace(/dist[\\/]cjs[\\/]index\.js$/, '')
  for (const f of ['dist/cjs/classes/queue-keys.js', 'dist/esm/classes/queue-keys.js']) {
    const { QueueKeys } = (await import(join(root, f))) as {
      QueueKeys: { prototype: { prefix: string; getQueueQualifiedName(n: string): string } }
    }
    QueueKeys.prototype.getQueueQualifiedName = function (name: string) {
      return `${this.prefix === 'bull' ? prefix : this.prefix}:${name}`
    }
  }
  const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
  const IORedis = require('ioredis') as typeof import('ioredis').default
  return new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
}

/** The platform SES account on the fake server (tools/parity), never AWS. */
async function fakePlatform() {
  const endpoint = process.env.SES_ENDPOINT
  if (!endpoint?.startsWith('http://127.0.0.1:')) throw new Error('fake SES only')
  const { loadPlatformEmailEnv } = await import('../../../../packages/config/src/env.ts')
  const { platformEmailFromEnv } = await import('../../../../packages/core/src/sender-email/platform.ts')
  const { makeSesClient } = await import('../../../../packages/notifications-ses/src/client.ts')
  const env = loadPlatformEmailEnv(process.env)
  const sesClient = makeSesClient({
    region: env.SES_REGION ?? '',
    accessKeyId: env.SES_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.SES_SECRET_ACCESS_KEY ?? '',
    endpoint,
    maxAttempts: 1,
  })
  return platformEmailFromEnv(env, { sesClient })
}

/**
 * The worker's channel apps (Amazon SES for a store's own account, WhatsApp), each built by its
 * real factory (`validateConfig`, `create`) but sending to the fake server: SES through the
 * client's endpoint seam, WhatsApp through its fetch seam with the Graph address swapped.
 */
async function fakeChannelRegistry<R extends { register(f: never): R }>(registry: R): Promise<R> {
  const endpoint = process.env.SES_ENDPOINT
  const fake = process.env.FAKE_HTTP_BASE
  if (!endpoint?.startsWith('http://127.0.0.1:') || !fake?.startsWith('http://127.0.0.1:')) throw new Error('fake servers only')
  const { sesFactory, SesChannel } = await import('../../../../packages/notifications-ses/src/ses.ts')
  const { makeSesClient } = await import('../../../../packages/notifications-ses/src/client.ts')
  const { whatsappFactory, WhatsappChannel, GRAPH_API } = await import('../../../../packages/notifications-whatsapp/src/whatsapp.ts')
  const ses = {
    ...sesFactory,
    create: (c: Parameters<typeof sesFactory.create>[0]) =>
      new SesChannel(c, makeSesClient({ ...c, endpoint, maxAttempts: 1 })),
  }
  const whatsapp = {
    ...whatsappFactory,
    create: (c: Parameters<typeof whatsappFactory.create>[0]) =>
      new WhatsappChannel(c, (url, init) => {
        if (!url.startsWith(GRAPH_API)) throw new Error(`unexpected Graph address ${url}`)
        return fetch(`${fake}/graph/v26.0${url.slice(GRAPH_API.length)}`, init)
      }),
  }
  return registry.register(ses as never).register(whatsapp as never)
}

/**
 * One message through the TS delivery path, `deliverMessageTo` with the store's channels from
 * `storeNotificationChannels` (platform account on the fake SES). WRS_CASE: { storeId, to, data }.
 */
async function deliverCase(template: string) {
  const c = JSON.parse(process.env.WRS_CASE ?? '{}') as { storeId: string; to: { email?: string; phone?: string }; data: object }
  const platform = await fakePlatform()
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { deliverMessageTo } = await import('../../../../packages/core/src/notifications/deliver-email.ts')
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = 'x'.repeat(32)
  return withStore(db, c.storeId, async (tx) => {
    const channels = await storeNotificationChannels(tx, c.storeId, { registry, settingsSecret, platform })
    return deliverMessageTo({ storeId: c.storeId, tx } as never, template as never, c.to, c.data as never, {
      registry,
      settingsSecret,
      channels,
    })
  })
}

/**
 * One order message through `deliverNotification` (the notifications worker's main path), the
 * store's channels on the fake servers. WRS_CASE: { storeId, orderId, template, custom?, requires?, resend? }.
 * No app extras: the Rust path refuses stores with apps that add them.
 */
async function notifyCase() {
  const c = JSON.parse(process.env.WRS_CASE ?? '{}') as {
    storeId: string
    orderId: string
    template: string
    custom?: object
    requires?: 'email' | 'phone'
    resend?: boolean
  }
  const platform = await fakePlatform()
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { deliverNotification } = await import('../../../../packages/core/src/notifications/deliver.ts')
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  return withStore(db, c.storeId, async (tx) => {
    const channels = await storeNotificationChannels(tx, c.storeId, { registry, settingsSecret, platform })
    return deliverNotification(
      { storeId: c.storeId, tx } as never,
      { orderId: c.orderId, template: c.template as never },
      {
        registry,
        settingsSecret,
        channels,
        storefrontUrl: process.env.STOREFRONT_URL,
        data: c.custom ? ({ custom: c.custom } as never) : undefined,
        requires: c.requires,
        resend: c.resend,
      },
    )
  })
}

/**
 * The facts the cart-suggestions estimate rests on, for one store: the AI's candidates and every
 * product's kinds (`suggestionShop`), the shared tokens and the average page tokens (the same
 * sample `averagePageTokens` reads, counted by the real token functions).
 */
async function cartFacts(storeId: string) {
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  const { suggestionShop } = await import('../../../../packages/core/src/cart-upsell/suggestion-facts.ts')
  const { cartUpsellSettings } = await import('../../../../packages/core/src/cart-upsell/app-settings.ts')
  const { cartSuggestionSharedTokens, cartSuggestionPageTokens } = await import('../../../../packages/ai/src/cart-suggestions.ts')
  const { descriptionText } = await import('../../../../packages/ai/src/product-writer/description.ts')
  const { sql } = await import('drizzle-orm')
  return withStore(db, storeId, async (tx) => {
    const shop = await suggestionShop(tx)
    const settings = await cartUpsellSettings(tx, storeId)
    const rows = (await tx.execute(
      sql`select p.id, p.title, p.description from product p where p.status = 'active' and p.is_gift_card = false and p.is_system_test = false order by md5(p.id::text) limit 120`,
    )) as unknown as { id: string; title: string; description: unknown }[]
    const total = rows.reduce(
      (sum, r) => sum + cartSuggestionPageTokens({ id: r.id, title: r.title, kinds: shop.products.get(r.id)?.kinds ?? [], description: descriptionText(r.description) }),
      0,
    )
    return {
      candidates: shop.candidates.map((c) => ({ id: c.id, kinds: c.kinds, pricePaise: c.pricePaise, preorder: c.preorder })),
      products: Object.fromEntries([...shop.products].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, c]) => [id, { kinds: c.kinds, buyable: c.buyable, preorder: c.preorder }])),
      shared: cartSuggestionSharedTokens({ candidates: shop.candidates, leaveOutInBox: settings.suggestions.leaveOutInBox }),
      avgPage: rows.length ? total / rows.length : 0,
    }
  })
}

const sweeps: Record<string, () => Promise<unknown>> = {
  'cart-suggestions': async () => {
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const { Queue } = require('bullmq') as typeof import('bullmq')
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const prefix = process.env.BULL_PREFIX ?? ''
    if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const queue = new Queue('{ai}-bulk-write', { connection, prefix })
    const { createCartSuggestionSweep } = await import('../../../worker/src/cart-suggestions.ts')
    const out = await createCartSuggestionSweep(db, queue as never).run()
    await queue.close()
    connection.disconnect()
    return out
  },
  'emails-stopped': async () => {
    const endpoint = process.env.SES_ENDPOINT
    if (!endpoint?.startsWith('http://127.0.0.1:')) throw new Error('fake SES only')
    const { loadPlatformEmailEnv } = await import('../../../../packages/config/src/env.ts')
    const { platformEmailFromEnv } = await import('../../../../packages/core/src/sender-email/platform.ts')
    const { makeSesClient } = await import('../../../../packages/notifications-ses/src/client.ts')
    const env = loadPlatformEmailEnv(process.env)
    const sesClient = makeSesClient({
      region: env.SES_REGION ?? '',
      accessKeyId: env.SES_ACCESS_KEY_ID ?? '',
      secretAccessKey: env.SES_SECRET_ACCESS_KEY ?? '',
      endpoint,
      maxAttempts: 1,
    })
    const platform = platformEmailFromEnv(env, { sesClient })
    const { createEmailsStoppedWatch } = await import('../../../worker/src/emails-stopped.ts')
    return createEmailsStoppedWatch(db, {
      adminUrl: process.env.ADMIN_URL ?? '',
      platform: platform as never,
      report: () => undefined,
    }).run()
  },
  'home-cards': async () =>
    (await import('../../../worker/src/home-cards.ts')).createHomeCardsRefresh(db).run(),
  'review-requests': async () =>
    (await import('../../../worker/src/reviews.ts')).createReviewRequestSweep(db).run(),
  'affiliate-commissions': async () =>
    (await import('../../../worker/src/affiliates.ts')).createAffiliateCommissionSweep(db).run(),
  'search-console-sweep': async () => {
    const redis = await testPrefixForDefaultQueues()
    const { createSearchConsoleSweep } = await import('../../../worker/src/search-console.ts')
    const s = createSearchConsoleSweep(redis as never, db)
    const out = await s.run()
    await s.appJobs.close()
    redis.disconnect()
    return out
  },
  'social-due-posts': async () => {
    const redis = await testPrefixForDefaultQueues()
    const { createSocialDueSweep } = await import('../../../worker/src/social.ts')
    const s = createSocialDueSweep(redis as never, db, { settingsSecret: 'x'.repeat(32), storefrontUrl: 'http://shop.test' })
    const out = await s.run()
    await s.appJobs.close()
    redis.disconnect()
    return out
  },
  'api-activity-prune': async () =>
    (await import('../../../worker/src/api-activity.ts')).createApiActivityPrune(db).run(),
  'store-activity-prune': async () =>
    (await import('../../../worker/src/store-activity.ts')).createStoreActivityPrune(db).run(),
  'automations-prune': async () =>
    (await import('../../../worker/src/automations-prune.ts')).createAutomationsPrune(db).run(),
  // createPixelsWorker needs Redis queues; its `prune` is exactly this call.
  'pixels-prune': async () =>
    (await import('../../../../packages/core/src/pixels/prune.ts')).runPixelPruneJob(db, new Date(), (m) =>
      console.error(m),
    ),
  'store-credit-expiry': async () =>
    (await import('../../../worker/src/store-credit-expiry.ts')).createStoreCreditExpiry(db).run(),
  'media-video-backfill': async () => {
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const { Queue } = require('bullmq') as typeof import('bullmq')
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const prefix = process.env.BULL_PREFIX ?? ''
    if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const queue = new Queue('{media}-video', { connection, prefix })
    const { createVideoBackfill } = await import('../../../worker/src/media-video.ts')
    const out = await createVideoBackfill(db, queue as never).run()
    await queue.close()
    connection.disconnect()
    return out
  },
  indexnow: async () => {
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const fake = process.env.FAKE_HTTP
    if (!fake) throw new Error('FAKE_HTTP required: never the real IndexNow')
    const redis = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379')
    // The real address goes in the query, so the fake server records where it would have gone.
    const fetchImpl = ((url: string, init?: RequestInit) =>
      fetch(`${fake}?u=${url}`, init)) as unknown as typeof fetch
    const { createIndexNowSweep } = await import('../../../worker/src/indexnow.ts')
    const out = await createIndexNowSweep(db, redis as never, fetchImpl).run()
    redis.disconnect()
    return out
  },
  'retention-prune': async () =>
    (await import('../../../worker/src/retention.ts')).createRetentionPrune(db).run(),
}

const run = name?.startsWith('cart-facts:')
  ? () => cartFacts(name.split(':')[1] ?? '')
  : name?.startsWith('deliver:')
  ? () => deliverCase(name.split(':')[2] ?? '')
  : name?.startsWith('notify:')
    ? notifyCase
    : sweeps[name ?? '']
if (!run) throw new Error(`no TS runner for ${name}`)
const out = await run()
console.log(JSON.stringify(out))
await db.$client.end()
process.exit(0)
