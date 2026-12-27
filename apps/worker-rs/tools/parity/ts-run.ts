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
    returnId?: string
    refundId?: string
    shipmentId?: string
  }
  const platform = await fakePlatform()
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { deliverNotification } = await import('../../../../packages/core/src/notifications/deliver.ts')
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  // The TS worker's own extras (installed apps' links and files), as notifications.ts passes them.
  const { appEmailExtras } = await import('../../../worker/src/app-events.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const extras = appEmailExtras(db as never, { settingsSecret, storefrontUrl: process.env.STOREFRONT_URL }, c.storeId)
  return withStore(db, c.storeId, async (tx) => {
    const channels = await storeNotificationChannels(tx, c.storeId, { registry, settingsSecret, platform })
    return deliverNotification(
      { storeId: c.storeId, tx } as never,
      { orderId: c.orderId, template: c.template as never, returnId: c.returnId, refundId: c.refundId, shipmentId: c.shipmentId },
      {
        registry,
        settingsSecret,
        channels,
        storefrontUrl: process.env.STOREFRONT_URL,
        extras,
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

/**
 * One restock job: the body of `createBackInStockWorker`'s processor (apps/worker/src/back-in-stock.ts)
 * with the store's channels on the fake servers (its registry would reach real SES and Meta), the
 * same settings, origin, message data and `sendRestockAlerts`. The minute between batches is
 * WRS_BATCH_PAUSE_MS here as on the Rust side. WRS_CASE: { storeId, variantId }.
 */
async function restockCase() {
  const c = JSON.parse(process.env.WRS_CASE ?? '{}') as { storeId: string; variantId: string }
  setTimeout(() => {
    console.error('restock case timed out')
    process.exit(3)
  }, 120_000).unref()
  const platform = await fakePlatform()
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { storefrontOriginFor } = await import('../../../../packages/core/src/domains/origin.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { withStore, product, store, variant } = await import('../../../../packages/db/src/index.ts')
  const pkg = '../../../../packages/plugin-back-in-stock/src'
  const bis = {
    ...(await import(`${pkg}/notify.ts`)),
    ...(await import(`${pkg}/settings.ts`)),
    ...(await import(`${pkg}/stock.ts`)),
    ...(await import(`${pkg}/messages.ts`)),
  }
  const { eq } = await import('drizzle-orm')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL || null
  const quota = bis.loadPlatformQuota(process.env)
  const pause = Number(process.env.WRS_BATCH_PAUSE_MS ?? '60000')
  const { storeId, variantId } = c
  const [settings, all, origin] = await withStore(db, storeId, async (tx) => [
    await bis.loadStoreSettings(tx, storeId),
    await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform }),
    storefrontUrl ? await storefrontOriginFor(tx, storeId, storefrontUrl) : null,
  ] as const)
  const channels = all.filter(
    (ch) => (ch.requires === 'email' && settings.emailEnabled) || (ch.requires === 'phone' && settings.whatsappEnabled),
  )
  if (channels.length === 0) return { sent: 0, skippedQuota: 0, failed: 0, stoppedForStock: false }
  const item = await withStore(db, storeId, async (tx) => {
    const [row] = await tx
      .select({ productTitle: product.title, productHandle: product.handle, variantTitle: variant.title })
      .from(variant)
      .innerJoin(product, eq(product.id, variant.productId))
      .where(eq(variant.id, variantId))
    const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
    return { productTitle: row?.productTitle ?? '', productHandle: row?.productHandle ?? '', variantTitle: row?.variantTitle, storeName: s?.name ?? '' }
  })
  return bis.sendRestockAlerts(
    {
      inStore: (fn) => withStore(db, storeId, fn),
      // Issue #1910: the worker sends with channels whose brand loader holds the closed store
      // transaction, and every email alert hangs. Compared against the intended behaviour:
      // each send in its own store transaction with the channels built there.
      channels: channels.map((ch) =>
        Object.assign(Object.create(Object.getPrototypeOf(ch)), ch, {
          send: (m: Parameters<typeof ch.send>[0]) =>
            withStore(db, storeId, async (tx) => {
              const fresh = await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform })
              const same = fresh.find((f) => f.id === ch.id)
              if (!same) throw new Error(`channel ${ch.id} gone`)
              return same.send(m)
            }),
        }),
      ),
      quota,
      unlimited: settings.unlimited,
      batchSize: settings.batchSize,
      availableStock: (vId) => withStore(db, storeId, (tx) => bis.availableStockFor(tx, vId)),
      buildMessage: (row) => ({
        data: {
          customerName: '',
          totalLabel: '',
          lines: [],
          paymentMethodLabel: '',
          ...bis.alertMessageData({ ...item, origin: origin ?? '', unsubscribeToken: row.unsubscribeToken }),
        },
      }),
      sleep: (_ms) => new Promise((r) => setTimeout(r, pause)),
    },
    storeId,
    variantId,
  )
}

/**
 * The member messages and Inbox emails (apps/worker/src/member-daily-summary.ts, member-reports.ts,
 * inbox-chat-emails.ts): the same store lists, store transactions and core calls, with the store's
 * channels on the fake servers and the clock at WRS_NOW (the TS sweeps take `now` for tests).
 */
async function memberCase(kind: 'daily' | 'reports' | 'inbox' | 'seo') {
  const now = new Date(process.env.WRS_NOW ?? '')
  if (Number.isNaN(now.getTime())) throw new Error('WRS_NOW needed')
  const platform = await fakePlatform()
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { sendDueDailySummaries } = await import('../../../../packages/core/src/member-account/alerts.ts')
  const { sendDueReports } = await import('../../../../packages/core/src/member-account/reports.ts')
  const { MEMBER_REPORTS } = await import('../../../../packages/core/src/member-account/alert-prefs.ts')
  const { sendInboxChatEmails } = await import('../../../../packages/core/src/inbox/chat-emails.ts')
  const dbm = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const adminUrl = process.env.ADMIN_URL ?? ''
  const opts = async (tx: never, storeId: string) => ({
    registry,
    settingsSecret,
    adminUrl,
    now,
    storefrontUrl: process.env.STOREFRONT_URL ?? '',
    channels: await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform }),
  })
  if (kind === 'seo') {
    // createSeoWeeklyEmail(...).run(now) (apps/worker/src/seo-weekly.ts), channels on the fakes.
    const { sendSeoWeeklyEmail } = await import('../../../../packages/core/src/seo/assistant/weekly-service.ts')
    const storeIds = await dbm.storesWithSearchConsoleConnected(db)
    let sent = 0
    for (const storeId of storeIds) {
      try {
        const result = await dbm.withStore(db, storeId, async (tx) => sendSeoWeeklyEmail({ storeId, tx } as never, (await opts(tx as never, storeId)) as never))
        if (result === 'sent') sent += 1
      } catch (err) {
        console.error('seo weekly email failed', storeId, err)
      }
    }
    return { stores: storeIds.length, sent }
  }
  if (kind === 'inbox') {
    const storeIds = await dbm.storesWithInboxChatEmails(db)
    const sent = { replies: 0, transcripts: 0, staff: 0 }
    for (const storeId of storeIds) {
      try {
        const n = await dbm.withStore(db, storeId, async (tx) => sendInboxChatEmails({ storeId, tx } as never, (await opts(tx as never, storeId)) as never))
        sent.replies += n.replies
        sent.transcripts += n.transcripts
        sent.staff += n.staff
      } catch (err) {
        console.error('inbox chat emails failed', storeId, err)
      }
    }
    return { stores: storeIds.length, ...sent }
  }
  const storeIds = kind === 'daily' ? await dbm.storesWithMemberDailySummaries(db) : await dbm.storesWithMemberReports(db)
  let sent = 0
  for (const storeId of storeIds) {
    for (const report of kind === 'daily' ? [null] : MEMBER_REPORTS) {
      try {
        sent += await dbm.withStore(db, storeId, async (tx) => {
          const o = (await opts(tx as never, storeId)) as never
          return report ? sendDueReports({ storeId, tx } as never, report, o) : sendDueDailySummaries({ storeId, tx } as never, o)
        })
      } catch (err) {
        console.error('member message failed', storeId, report, err)
      }
    }
  }
  return { stores: storeIds.length, sent }
}

/**
 * `createBugReportSync(...).run` (apps/worker/src/bug-report-sync.ts): GitHub on the fake server
 * (fetch seam, a made-up token), the reporter's email on the fake SES platform account, WhatsApp
 * through the store's channels on the fake Graph, the clock at WRS_NOW.
 */
/** Date frozen at WRS_NOW, before the sweep's code loads (as worker-rs reads its clock). */
function freezeDate() {
  const frozen = Date.parse(process.env.WRS_NOW ?? '')
  if (Number.isNaN(frozen)) throw new Error('WRS_NOW needed')
  const RealDate = Date
  class FrozenDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(frozen)
      else super(...(args as [string]))
    }
    static override now() {
      return frozen
    }
  }
  globalThis.Date = FrozenDate as DateConstructor
}

/**
 * `createMarketingWorker().tick` (apps/worker/src/marketing.ts) step for step, its send queue under
 * the test prefix and `depsFor` with the built-in channels on the fake SES and WhatsApp (never AWS
 * or Meta) in place of `registriesForStore`.
 */
async function marketingTickCase() {
  freezeDate()
  const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
  const { Queue } = require('bullmq') as typeof import('bullmq')
  const IORedis = require('ioredis') as typeof import('ioredis').default
  const prefix = process.env.BULL_PREFIX ?? ''
  if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
  const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
  const sendQueue = new Queue('{marketing}-send', { connection, prefix })
  const { enrolDue, processDueRuns } = await import('../../../../packages/core/src/marketing/automations.ts')
  const { startDueCampaigns } = await import('../../../../packages/core/src/marketing/campaigns.ts')
  const { storefrontOriginFor } = await import('../../../../packages/core/src/domains/origin.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { storesWithMarketingWork, withStore } = await import('../../../../packages/db/src/index.ts')
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const platform = await fakePlatform()
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL ?? ''
  const storeIds = await storesWithMarketingWork(db)
  let queued = 0
  let enrolled = 0
  let steps = 0
  for (const storeId of storeIds) {
    try {
      const sending = await withStore(db, storeId, (tx) => startDueCampaigns(tx, storeId, settingsSecret))
      for (const campaignId of sending) {
        await sendQueue.add('batch', { storeId, campaignId }, { jobId: `campaign-${campaignId}`, removeOnComplete: true, removeOnFail: true })
        queued += 1
      }
      enrolled += await withStore(db, storeId, (tx) => enrolDue(tx, storeId, settingsSecret))
      const r = await withStore(db, storeId, async (tx) =>
        processDueRuns(tx, storeId, {
          registry,
          settingsSecret,
          storefrontUrl: await storefrontOriginFor(tx, storeId, storefrontUrl),
          // The store's channels as the worker resolves them, the platform account on the fake SES.
          channels: await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform } as never),
        } as never),
      )
      steps += r.processed
    } catch (err) {
      console.error('marketing tick failed', storeId, err)
    }
  }
  await sendQueue.close()
  connection.disconnect()
  return { stores: storeIds.length, queued, enrolled, steps }
}

/**
 * The `{marketing}-send` Worker's processor for each job of WRS_CASE in turn: up to 10
 * `sendCampaignBatch` calls, the store's channels (own WhatsApp, platform email) on the fakes.
 */
async function marketingSendCase() {
  freezeDate()
  const jobs = JSON.parse(process.env.WRS_CASE ?? '[]') as { storeId: string; campaignId: string }[]
  const { sendCampaignBatch } = await import('../../../../packages/core/src/marketing/campaigns.ts')
  const { storefrontOriginFor } = await import('../../../../packages/core/src/domains/origin.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const platform = await fakePlatform()
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL ?? ''
  const out = []
  for (const { storeId, campaignId } of jobs) {
    let sent = 0
    let failed = 0
    for (let i = 0; i < 10; i++) {
      const r = await withStore(db, storeId, async (tx) =>
        sendCampaignBatch(
          tx,
          storeId,
          {
            registry,
            settingsSecret,
            storefrontUrl: await storefrontOriginFor(tx, storeId, storefrontUrl),
            channels: await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform } as never),
          } as never,
          campaignId,
        ),
      )
      sent += r.sent
      failed += r.failed
      if (r.done) break
    }
    out.push({ sent, failed })
  }
  return out
}

/** `createSocialDueSweep().runRoutines` as the worker builds it; Date at WRS_NOW, Math.random at WRS_RAND. */
async function socialRoutinesCase() {
  freezeDate()
  const r = Number(process.env.WRS_RAND)
  if (Number.isNaN(r)) throw new Error('WRS_RAND needed')
  Math.random = () => r
  const redis = await testPrefixForDefaultQueues()
  const { createSocialDueSweep } = await import('../../../worker/src/social.ts')
  const s = createSocialDueSweep(redis as never, db, { settingsSecret: process.env.SETTINGS_SECRET ?? '', storefrontUrl: process.env.STOREFRONT_URL ?? '' })
  const out = await s.runRoutines()
  await s.appJobs.close()
  redis.disconnect()
  return out
}

async function bugReportSyncCase() {
  const token = process.env.GITHUB_ISSUES_TOKEN
  if (!token) return { skipped: 1 }
  const fake = process.env.FAKE_HTTP_BASE
  if (!fake?.startsWith('http://127.0.0.1:')) throw new Error('fake servers only')
  const now = new Date(process.env.WRS_NOW ?? '')
  if (Number.isNaN(now.getTime())) throw new Error('WRS_NOW needed')
  const { bugReportSyncDeps, pollBugReports } = await import('../../../../packages/core/src/bug-reports/github-sync.ts')
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const platform = await fakePlatform()
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const github = 'https://api.github.com/'
  const fetchImpl = ((url: string, init?: RequestInit) => {
    if (!url.startsWith(github)) throw new Error(`unexpected address ${url}`)
    return fetch(`${fake}/github/${url.slice(github.length)}`, init)
  }) as typeof fetch
  const deps = bugReportSyncDeps({
    token,
    repo: process.env.GITHUB_ISSUES_REPO ?? '',
    codeRepo: process.env.GITHUB_CODE_REPO,
    adminUrl: process.env.ADMIN_URL,
    storeChannels: async (tx, storeId) => storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform }),
    fetch: fetchImpl,
  })
  if (!deps.github || !deps.notify) throw new Error('bug report deps missing')
  return pollBugReports(
    db,
    { ...deps, github: deps.github, notify: { ...deps.notify, platform }, now: () => now },
    { budget: 40, minAgeMs: 10 * 60_000 },
  )
}

/** `createWhatsappAppSync(...).run` with Graph on the fake server and the clock at WRS_NOW. */
async function whatsappSyncCase() {
  const appSecret = process.env.META_APP_SECRET
  if (!appSecret) return { skipped: 1 }
  const fake = process.env.FAKE_HTTP_BASE
  if (!fake?.startsWith('http://127.0.0.1:')) throw new Error('fake servers only')
  const { sweepWhatsappAppSync } = await import('../../../../packages/core/src/platform-apps/whatsapp-app-sync.ts')
  const graph = 'https://graph.facebook.com/'
  const fetchImpl = ((url: string, init: RequestInit) => {
    if (!url.startsWith(graph)) throw new Error(`unexpected address ${url}`)
    return fetch(`${fake}/graph/${url.slice(graph.length)}`, init)
  }) as typeof fetch
  return sweepWhatsappAppSync(db, {
    fetchImpl,
    appSecret,
    settingsSecret: process.env.SETTINGS_SECRET ?? '',
    previousSecrets: [],
    now: new Date(process.env.WRS_NOW ?? ''),
  })
}


/**
 * The automation trigger and step queues' processors as apps/worker/src/automations.ts builds them
 * (built-in actions with Redis caps, installed apps' actions, Growth's exits), one job per WRS_CASE
 * entry in turn; Date frozen at WRS_NOW first, as worker-rs and its render step read it.
 */
async function automationJobs(kind: 'step' | 'trigger') {
  const frozen = Date.parse(process.env.WRS_NOW ?? '')
  if (Number.isNaN(frozen)) throw new Error('WRS_NOW needed')
  const RealDate = Date
  class FrozenDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(frozen)
      else super(...(args as [string]))
    }
    static override now() {
      return frozen
    }
  }
  globalThis.Date = FrozenDate as DateConstructor
  const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
  const { Queue } = require('bullmq') as typeof import('bullmq')
  const IORedis = require('ioredis') as typeof import('ioredis').default
  const prefix = process.env.BULL_PREFIX ?? ''
  if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
  const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
  const steps = new Queue('{automations}-step', { connection, prefix })
  const server = await import('../../../../packages/core/src/automations/server.ts')
  const { growthExitCheck } = await import('../../../../packages/core/src/marketing/growth-engine.ts')
  const { storeAppContext } = await import('../../../../packages/core/src/plugins/events.ts')
  const { createRedisRateLimitStore } = await import('../../../../packages/core/src/rate-limit/redis-store.ts')
  const { createRedisConcurrencyStore } = await import('../../../../packages/core/src/rate-limit/concurrency.ts')
  const { getRegistries } = await import('../../../../packages/core/src/plugins/registries.ts')
  const { appDeps } = await import('../../../worker/src/app-events.ts')
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL ?? ''
  server.registerBuiltinActions({
    settingsSecret,
    storefrontUrl,
    rateLimit: createRedisRateLimitStore(connection as never),
    concurrency: createRedisConcurrencyStore(connection as never),
  })
  const apps = appDeps(db as never, { settingsSecret, storefrontUrl })
  const deps = {
    evaluate: server.evaluateRules,
    loadSubject: server.loadSubjectData,
    resolveAction: server.actionResolver({
      plugins: getRegistries().plugins,
      pluginContext: (storeId: string, pluginId: string) => storeAppContext(apps, storeId, `automation:${pluginId}`),
    }),
    exitCheck: growthExitCheck,
    log: (m: string) => console.error(m),
  }
  const opts = { settingsSecret, storefrontUrl, adminUrl: process.env.ADMIN_URL ?? '' }
  const out: unknown[] = []
  for (const job of JSON.parse(process.env.WRS_CASE ?? '[]') as { storeId: string; runId: string; outboxId: string }[]) {
    try {
      if (kind === 'step') {
        const r = await server.runStepJob(db as never, job, deps as never, steps as never)
        out.push({ nodes: r.nodes, parked: r.parked?.status ?? 'done' })
      } else {
        const alert =
          (await server.deliverOwnerAlertRow(db as never, job, opts as never)) ||
          (await server.deliverGatewayAlertRow(db as never, job, opts as never)) ||
          (await server.deliverContractAlertRow(db as never, job, opts as never))
        out.push(alert ? { alert: true } : await server.runTriggerJob(db as never, job, steps as never))
      }
    } catch (err) {
      out.push({ error: err instanceof Error ? err.message : String(err) })
    }
  }
  await steps.close()
  connection.disconnect()
  return out
}

const sweeps: Record<string, () => Promise<unknown>> = {
  'member-daily-summary': () => memberCase('daily'),
  'member-daily-summary:pm': () => memberCase('daily'),
  'member-reports': () => memberCase('reports'),
  'member-reports:monthly': () => memberCase('reports'),
  'inbox-chat-emails': () => memberCase('inbox'),
  'seo-weekly-email': () => memberCase('seo'),
  'automations-tick': async () => {
    // runTickJob as apps/worker/src/automations.ts builds it (Growth's sweeps included), its step
    // queue under the test prefix. The tick calls `new Date()` itself: Date is frozen at WRS_NOW
    // (as Rust reads it) before any of its code loads.
    const frozen = Date.parse(process.env.WRS_NOW ?? '')
    if (Number.isNaN(frozen)) throw new Error('WRS_NOW needed')
    const RealDate = Date
    class FrozenDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(frozen)
        else super(...(args as [string]))
      }
      static override now() {
        return frozen
      }
    }
    globalThis.Date = FrozenDate as DateConstructor
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const { Queue } = require('bullmq') as typeof import('bullmq')
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const prefix = process.env.BULL_PREFIX ?? ''
    if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const queue = new Queue('{automations}-step', { connection, prefix })
    const { runTickJob } = await import('../../../../packages/core/src/automations/engine/jobs-run.ts')
    const { growthSweep } = await import('../../../../packages/core/src/marketing/growth-engine.ts')
    const secret = process.env.SETTINGS_SECRET ?? ''
    const sweeps = [
      (tx: never, storeId: string, now: Date, start: never) => growthSweep(tx, storeId, secret, now, start),
    ]
    const out = await runTickJob(db, queue as never, (m: string) => console.error(m), sweeps as never)
    await queue.close()
    connection.disconnect()
    return out
  },
  'automations-step': () => automationJobs('step'),
  'automations-trigger': () => automationJobs('trigger'),
  'whatsapp-app-sync': whatsappSyncCase,
  'bug-report-sync': bugReportSyncCase,
  'marketing-tick': marketingTickCase,
  'marketing-send': marketingSendCase,
  'social-routines': socialRoutinesCase,
  'whatsapp-app-sync:nosecret': whatsappSyncCase,
  'outbox-relay': async () => {
    // The relay worker's processor (apps/worker/src/outbox-relay.ts) with every queue under the
    // test prefix; staff push only with VAPID keys, as pushWorkerFromEnv; no sales store.
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const { Queue } = require('bullmq') as typeof import('bullmq')
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const prefix = process.env.BULL_PREFIX ?? ''
    if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
    if (process.env.PLATFORM_SALES_STORE_ID) throw new Error('no sales store in the relay case')
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const names = ['{notifications}-send', '{apps}-events', '{apps}-jobs', '{push}-send', '{push}-mobile', '{inbox}-whatsapp-send', '{domains}-route', '{automations}-trigger', '{pixels}-order', '{back-in-stock}-restock']
    const q = Object.fromEntries(names.map((n) => [n, new Queue(n, { connection, prefix })]))
    const { relayStoreOutbox } = await import('../../../../packages/core/src/outbox/relay.ts')
    const { getRegistries } = await import('../../../../packages/core/src/plugins/registries.ts')
    const { storesWithUndispatchedOutboxEvents } = await import('../../../../packages/db/src/index.ts')
    const { noteIndexNowRemoved } = await import('../../../worker/src/indexnow.ts')
    const deps = {
      db,
      plugins: getRegistries(),
      notifications: q['{notifications}-send'],
      appEvents: q['{apps}-events'],
      inventoryRestock: q['{back-in-stock}-restock'],
      domainRoutes: q['{domains}-route'],
      automationTriggers: q['{automations}-trigger'],
      pixelOrders: q['{pixels}-order'],
      push: process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? q['{push}-send'] : undefined,
      mobilePush: q['{push}-mobile'],
      inboxWhatsapp: q['{inbox}-whatsapp-send'],
      appJobs: q['{apps}-jobs'],
      indexNowRemoved: (storeId: string, paths: string[]) => noteIndexNowRemoved(connection as never, storeId, paths),
      salesStoreId: undefined,
    }
    const storeIds = await storesWithUndispatchedOutboxEvents(db)
    let dispatched = 0
    let failed = 0
    for (const storeId of storeIds) {
      try {
        const r = await relayStoreOutbox(deps as never, storeId)
        dispatched += r.dispatched
        failed += r.failed
      } catch (err) {
        console.error('outbox relay failed', storeId, err)
      }
    }
    for (const queue of Object.values(q)) await queue.close()
    connection.disconnect()
    return { stores: storeIds.length, dispatched, failed }
  },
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
  // The daily rates, as `createFxRates` runs them, with fetch sent to the fake ECB file. Only the
  // real ECB address is swapped: anything else is refused.
  'fx-rates': async () => {
    const { refreshExchangeRates } = await import('../../../../packages/core/src/markets/rates.ts')
    const fake = process.env.FX_ECB_URL
    if (!fake?.startsWith('http://127.0.0.1:')) throw new Error('fake ECB only')
    return refreshExchangeRates(db, {
      fetch: ((u: string, init?: RequestInit) => {
        if (u !== 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml') throw new Error(`unexpected fetch ${u}`)
        return fetch(fake, init)
      }) as typeof fetch,
    })
  },
  // The sender domain poll, as `createSenderEmailPoller` runs it, with the platform account's
  // SES identities pointed at the fake server (the SDK client's endpoint seam).
  'sender-email-verify': async () => {
    const endpoint = process.env.SES_ENDPOINT
    if (!endpoint?.startsWith('http://127.0.0.1:')) throw new Error('fake SES only')
    const { pollSenderEmails } = await import('../../../../packages/core/src/sender-email/service.ts')
    const { loadPlatformEmailEnv } = await import('../../../../packages/config/src/env.ts')
    const { platformEmailFromEnv } = await import('../../../../packages/core/src/sender-email/platform.ts')
    const { SesIdentityProvider } = await import('../../../../packages/notifications-ses/src/identity.ts')
    const { makeSesClient } = await import('../../../../packages/notifications-ses/src/client.ts')
    const env = loadPlatformEmailEnv(process.env)
    const creds = { region: env.SES_REGION ?? '', accessKeyId: env.SES_ACCESS_KEY_ID ?? '', secretAccessKey: env.SES_SECRET_ACCESS_KEY ?? '' }
    const identities = new SesIdentityProvider(
      { ...creds, configurationSetName: env.SES_CONFIGURATION_SET },
      makeSesClient({ ...creds, endpoint, maxAttempts: 1 }),
    )
    const platform = platformEmailFromEnv(env)
    return pollSenderEmails(db, { identities, reservedDomains: platform.reservedDomains, log: (m) => console.error(m) })
  },
  // The token sweep, as `createShopifyTokenSweep` runs it, with Shopify's token exchange sent to
  // the fake server (`migrateSavedAppToken`'s fetch seam).
  'shopify-token-sweep': async () => {
    const base = process.env.SHOPIFY_OAUTH_BASE
    if (!base?.startsWith('http://127.0.0.1:')) throw new Error('fake Shopify only')
    const { migrateSavedAppToken } = await import('../../../../packages/plugin-shopify-import/src/connection.ts')
    const { storesWithShopifyConnections, withStore } = await import('../../../../packages/db/src/index.ts')
    const fakeFetch = ((u: string, init?: RequestInit) => {
      const m = /^https:\/\/([^/]+)(\/admin\/oauth\/access_token)$/.exec(u)
      if (!m) throw new Error(`unexpected fetch ${u}`)
      return fetch(`${base}/${m[1]}${m[2]}`, init)
    }) as typeof fetch
    const { shopifyAppFromEnv } = await import('../../../../packages/plugin-shopify-import/src/app-install.ts')
    let migrated = 0
    let failed = 0
    for (const storeId of await storesWithShopifyConnections(db)) {
      const result = await withStore(db, storeId, (tx) =>
        migrateSavedAppToken(tx, process.env.SETTINGS_SECRET ?? '', shopifyAppFromEnv(process.env), fakeFetch),
      ).catch(() => 'failed' as const)
      if (result === 'migrated') migrated++
      if (result === 'failed') failed++
    }
    return { migrated, failed }
  },
  // Harness helper, not a sweep: the connections' credentials opened (rows from run.py), fresh
  // token times as minutes from now.
  'shopify-state': async () => {
    const { decryptSecret } = await import('../../../../packages/core/src/secrets.ts')
    const rows = JSON.parse(process.env.WRS_ROWS ?? '[]') as [string, string, string][]
    const rel = (t: string) => `+${Math.round((Date.parse(t) - Date.now()) / 60000)}min`
    return rows.map(([shop, blob, age]) => {
      let cred: unknown
      try {
        cred = JSON.parse(decryptSecret(blob, process.env.SETTINGS_SECRET ?? ''))
      } catch {
        cred = 'unopenable'
      }
      if (cred && typeof cred === 'object' && String((cred as { accessToken?: unknown }).accessToken).startsWith('new')) {
        const c = cred as Record<string, unknown>
        for (const k of ['expiresAt', 'refreshExpiresAt']) if (typeof c[k] === 'string') c[k] = rel(c[k] as string)
      }
      return [shop, JSON.stringify(cred), Number(age) < 120 ? 'updated now' : 'unchanged']
    })
  },
  'import-snapshot-cleanup': async () =>
    (await import('../../../worker/src/import-snapshots.ts')).createImportSnapshotCleanup(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run(),
  'rollouts-tick': async () => (await import('../../../worker/src/rollouts.ts')).createRolloutsTick(db).run(),
  'shipping-tracker': async () => {
    // Every courier call goes to the fake server (/courier/<host>/<path>); any other address
    // throws, so a parity run can never reach a real courier.
    const base = process.env.FAKE_HTTP_BASE
    if (!base) throw new Error('FAKE_HTTP_BASE is required')
    const hosts = [
      'track.delhivery.com',
      'api.rapidshyp.com',
      'apiv2.shiprocket.in',
      'app.shipway.com',
      'shipment.xpressbees.com',
      'apigateway.bluedart.com',
      'blktracksvc.dtdc.com',
      'app.elite.ekartlogistics.in',
      'dale.shadowfax.in',
      'express.api.dhl.com',
      'apis-sandbox.fedex.com',
      'app.shipglobal.in',
    ]
    // The demo courier reads Date.now for its event times: frozen at WRS_NOW like the Rust side.
    const frozen = Date.parse(process.env.WRS_NOW ?? '')
    if (Number.isNaN(frozen)) throw new Error('WRS_NOW needed')
    Date.now = () => frozen
    const real = globalThis.fetch
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const m = /^https:\/\/([^/]+)(\/.*)?$/.exec(url)
      if (!m || !hosts.includes(m[1] ?? '')) throw new Error(`parity: refused a call to ${url}`)
      return real(`${base}/courier/${m[1]}${m[2] ?? ''}`, init)
    }) as typeof fetch
    return (await import('../../../worker/src/shipping.ts'))
      .createShippingTracker(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' })
      .run()
  },
  'retention-prune': async () =>
    (await import('../../../worker/src/retention.ts')).createRetentionPrune(db).run(),
}

const run = name?.startsWith('restock:')
  ? restockCase
  : name?.startsWith('cart-facts:')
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
