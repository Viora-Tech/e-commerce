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
 * `createLoyaltySweep(...).run` (apps/worker/src/loyalty.ts) step for step: the same store list,
 * transactions and core calls, the Date frozen at WRS_NOW, and `deliverEmailTo` given the store's
 * channels with the platform account on the fake SES (never AWS) in place of `registriesForStore`.
 */
async function loyaltyCase() {
  freezeDate()
  const platform = await fakePlatform()
  const core = await import('../../../../packages/core/src/index.ts')
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { dayStart, formatInZone } = await import('../../../../packages/dates/src/index.ts')
  const { storesWithLoyaltyPoints, withStore } = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL
  const runStore = async (storeId: string, now: Date) => {
    const counts = { granted: 0, credited: 0, cancelled: 0, reminded: 0 }
    const settings = await withStore(db, storeId, async (tx) => {
      const state = await core.loyaltyState(tx, storeId)
      if (!state.installed) return null
      const ctx = { storeId, tx }
      counts.granted += await core.grantReviewPoints(ctx, state.settings, now)
      counts.granted += await core.grantBirthdayPoints(ctx, state.settings, now)
      return state.settings
    })
    if (!settings) return counts
    const ids = await withStore(db, storeId, (tx) => core.duePointEntryIds({ storeId, tx }, now))
    for (const id of ids) {
      try {
        const done = await withStore(db, storeId, (tx) =>
          core.creditDueEntry({ storeId, tx }, id, settings, now),
        )
        if (done === 'credited') counts.credited += 1
        if (done === 'cancelled') counts.cancelled += 1
      } catch (err) {
        console.error('loyalty points credit failed', storeId, id, err)
      }
    }
    await withStore(db, storeId, (tx) => core.runLoyaltySweepSteps({ storeId, tx }, settings, now))
    counts.reminded += await withStore(db, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const due = await core.unsentLoyaltyEmails(ctx, { templates: ['points_expiring'] })
      if (due.length === 0) return 0
      const base = (await core.storefrontOriginFor(tx, storeId, storefrontUrl ?? '')).replace(/\/+$/, '')
      const channels = await storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform })
      let sent = 0
      for (const r of due) {
        const data = r.data as { expiringPoints: number; lastDay: string; balancePoints: number }
        const on = core.loyaltyEmailOn(settings, core.loyaltyEmailKey(r.template, r.data))
        if (r.email && on) {
          await core.deliverEmailTo(
            ctx,
            'points_expiring',
            r.email,
            {
              customerName: r.name?.split(' ')[0] || 'there',
              actionUrl: base ? `${base}/account/points` : undefined,
              points: {
                expiringPoints: data.expiringPoints,
                lastDay: formatInZone(dayStart(data.lastDay), { day: 'numeric', month: 'long', year: 'numeric' }),
                balancePoints: data.balancePoints,
              },
            },
            { registry, settingsSecret, channels } as never,
          )
          sent += 1
        }
        await core.markLoyaltyEmailsSent(ctx, [r.id], now)
      }
      return sent
    })
    return counts
  }
  const now = new Date()
  const storeIds = await storesWithLoyaltyPoints(db)
  const total = { granted: 0, credited: 0, cancelled: 0, reminded: 0 }
  for (const storeId of storeIds) {
    try {
      const c = await runStore(storeId, now)
      total.granted += c.granted
      total.credited += c.credited
      total.cancelled += c.cancelled
      total.reminded += c.reminded
    } catch (err) {
      console.error('loyalty points sweep failed', storeId, String(err))
    }
  }
  return { stores: storeIds.length, ...total }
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

/**
 * The queue workers jobs/queue_workers takes over (notifications, push, mobile-push,
 * inbox-whatsapp-send, pixels-order, pixels-send, channel-sync, back-in-stock): each job of
 * WRS_CASE ([{ data, attemptsMade?, attempts? }]) through the same processor body as apps/worker
 * builds it, queues under the test prefix, the store's channels on the fake servers, and every
 * outside address (Expo, Meta, Google, OpenAI) rewritten to the fake server. A thrown job is
 * `{ error }`, as worker-rs's `queue-jobs` prints it.
 */
async function queueCase(queueName: string) {
  // Restocks and push marks write the real time on both sides (compared as <now>).
  if (!['{back-in-stock}-restock', '{push}-send', '{push}-mobile'].includes(queueName)) freezeDate()
  const fake = process.env.FAKE_HTTP_BASE ?? ''
  if (!fake.startsWith('http://127.0.0.1:')) throw new Error('fake server only')
  const realFetch = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (u.hostname === '127.0.0.1') return realFetch(input as never, init)
    if (u.host === 'exp.host') return realFetch(`${fake}/expo`, init)
    return realFetch(`${fake}/outside/${u.host}${u.pathname}${u.search}`, init)
  }) as typeof fetch
  const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
  const { Queue } = require('bullmq') as typeof import('bullmq')
  const IORedis = require('ioredis') as typeof import('ioredis').default
  const prefix = process.env.BULL_PREFIX ?? ''
  if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
  const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
  const { storeNotificationChannels } = await import('../../../../packages/core/src/sender-email/channels.ts')
  const { builtInNotificationRegistry } = await import('../../../../packages/core/src/notifications/settings.ts')
  const { withStore } = await import('../../../../packages/db/src/index.ts')
  const registry = await fakeChannelRegistry(builtInNotificationRegistry())
  const platform = await fakePlatform()
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const storefrontUrl = process.env.STOREFRONT_URL || undefined
  const adminUrl = process.env.ADMIN_URL || undefined
  const channelsOf = (tx: never, storeId: string) => storeNotificationChannels(tx, storeId, { registry, settingsSecret, platform } as never)
  // Channels built in one transaction send in a fresh one (the brand loader reads through it).
  const sendLater = async (storeId: string) => {
    const built = await withStore(db, storeId, (tx) => channelsOf(tx as never, storeId))
    return built.map((ch) =>
      Object.assign(Object.create(Object.getPrototypeOf(ch)), ch, {
        send: (m: never) => withStore(db, storeId, async (tx) => (await channelsOf(tx as never, storeId)).find((f) => f.id === ch.id)!.send(m)),
        sendMarketing: (m: never) =>
          withStore(db, storeId, async (tx) => {
            const same = (await channelsOf(tx as never, storeId)).find((f) => f.id === ch.id) as unknown as { sendMarketing(m: never): Promise<unknown> }
            return same.sendMarketing(m)
          }),
      }),
    )
  }
  const queues: Record<string, InstanceType<typeof Queue>> = {}
  const queue = (n: string) => (queues[n] ??= new Queue(n, { connection, prefix }))
  type Case = { data: Record<string, unknown> & { storeId: string }; attemptsMade?: number; attempts?: number; failedReason?: string }
  let run: (c: Case) => Promise<unknown>
  if (queueName === '{notifications}-send') {
    const { notificationJobRunner } = await import('../../../worker/src/notifications.ts')
    const { notifyMembersOfNewOrder } = await import('../../../../packages/core/src/member-account/alerts.ts')
    const { appEventForTemplate, enqueueAppEvent } = await import('../../../../packages/core/src/plugins/events.ts')
    const { deliverNotification } = await import('../../../../packages/core/src/notifications/deliver.ts')
    const { appEmailExtras } = await import('../../../worker/src/app-events.ts')
    const opts = { settingsSecret, storefrontUrl, adminUrl, appEvents: queue('{apps}-events') as never }
    const runner = notificationJobRunner(db as never, opts)
    const orderTemplates = (t: string) =>
      !['newsletter_confirm', 'contact_message', 'back_in_stock_confirm', 'review_request', 'review_reminder', 'affiliate_update', 'affiliate_application', 'review_reply', 'question_answered', 'question_asked', 'review_reward'].includes(t)
    run = async (c) => {
      const d = c.data as Record<string, never> & { storeId: string; orderId: string; template: string }
      // Messages without an order: the runner itself (the cases return before any channel is built).
      if (!orderTemplates(d.template)) return runner({ data: d as never, attemptsMade: c.attemptsMade ?? 0, updateData: async () => {} })
      // The order path of notificationJobRunner step for step, the channels on the fake servers.
      if (d.template === 'order_placed' && !d.resend && (c.attemptsMade ?? 0) === 0 && adminUrl) {
        await withStore(db, d.storeId, async (tx) =>
          notifyMembersOfNewOrder({ storeId: d.storeId, tx } as never, d.orderId, { registry, settingsSecret, adminUrl, channels: await channelsOf(tx as never, d.storeId) } as never),
        ).catch((err: unknown) => console.error('new order member alert failed', err))
      }
      const event = appEventForTemplate(d.template as never)
      if (event && !d.resend) await enqueueAppEvent(opts.appEvents, { storeId: d.storeId, event, orderId: d.orderId } as never)
      const results = await withStore(db, d.storeId, async (tx) =>
        deliverNotification(
          { storeId: d.storeId, tx } as never,
          { orderId: d.orderId, template: d.template as never, returnId: d.returnId, refundId: d.refundId, shipmentId: d.shipmentId },
          {
            registry,
            settingsSecret,
            channels: await channelsOf(tx as never, d.storeId),
            storefrontUrl,
            extras: appEmailExtras(db as never, opts, d.storeId),
            data: d.custom ? ({ custom: d.custom } as never) : undefined,
            requires: d.requires,
            resend: d.key !== undefined,
          },
        ),
      )
      const failed = results.filter((r) => !r.ok && !r.skipped)
      if (failed.length > 0) throw new Error(failed.map((r) => `${r.channel}: ${r.error}`).join('; '))
      return results
    }
  } else if (queueName === '{push}-send') {
    const { deliverPushJob } = await import('../../../../packages/core/src/push/deliver.ts')
    const webpush = require(Bun.resolveSync('web-push', join(import.meta.dir, '../../../worker'))) as typeof import('web-push')
    const vapid = { publicKey: process.env.VAPID_PUBLIC_KEY ?? '', privateKey: process.env.VAPID_PRIVATE_KEY ?? '', subject: process.env.VAPID_SUBJECT ?? 'mailto:support@koomerce.app' }
    // webPushSender (apps/worker/src/push.ts). `sendNotification` always speaks https; the fake push
    // service is plain http, so the same request (`generateRequestDetails`, what sendNotification
    // sends) goes out through fetch, with sendNotification's error for a non-2xx answer.
    const send = async (device: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => {
      try {
        const r = webpush.generateRequestDetails({ endpoint: device.endpoint, keys: device.keys }, payload, { vapidDetails: vapid, TTL: 6 * 60 * 60, urgency: 'high', timeout: 15_000 })
        const res = await fetch(r.endpoint, { method: r.method, headers: r.headers as never, body: r.body as never })
        await res.arrayBuffer()
        if (res.status < 200 || res.status > 299) throw Object.assign(new Error('Received unexpected response code'), { statusCode: res.status })
        return { ok: true }
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        const error = err instanceof Error ? err.message : String(err)
        return { ok: false, gone: status === 404 || status === 410, error: `${status ?? ''} ${error}`.trim() }
      }
    }
    run = (c) => deliverPushJob(db as never, c.data as never, { send: send as never, settingsSecret, log: (m: string) => console.error(m) } as never)
  } else if (queueName === '{push}-mobile') {
    const { deliverMobilePushJob } = await import('../../../../packages/core/src/push/mobile-deliver.ts')
    run = (c) => deliverMobilePushJob(db as never, c.data as never, { fetch, log: (m: string) => console.error(m) } as never)
  } else if (queueName === '{inbox}-whatsapp-send') {
    const inbox = await import('../../../../packages/core/src/inbox/server.ts')
    const io = inbox.inboxWhatsappDbIo(db as never, (tx: never, storeId: string) => channelsOf(tx, storeId) as never)
    run = async (c) => {
      const result = await inbox.sendInboxWhatsappReply(io, c.data as never, { attemptsMade: c.attemptsMade ?? 0, attempts: c.attempts ?? 1 })
      if (result.done === 'retry') throw new Error(`WhatsApp send will retry: ${result.error}`)
      if (result.done === 'skipped') return `skipped: ${result.why}`
      await inbox.publishInboxEvents(connection as never, result.events)
      return result.done
    }
  } else if (queueName === '{pixels}-order') {
    const { deliverPixelAlertRow } = await import('../../../../packages/core/src/pixels/alerts.ts')
    const { runPixelOrderJob } = await import('../../../../packages/core/src/pixels/order-trigger.ts')
    run = async (c) =>
      (await deliverPixelAlertRow(db as never, c.data as never, { settingsSecret, adminUrl: adminUrl ?? '', registry, channels: await sendLater(c.data.storeId) } as never))
        ? { alert: true }
        : runPixelOrderJob(db as never, c.data as never, queue('{pixels}-send') as never)
  } else if (queueName === '{pixels}-send') {
    const { runPixelSendJob } = await import('../../../../packages/core/src/pixels/send.ts')
    run = async (c) => ({
      outcome: await runPixelSendJob(db as never, c.data as never, { settingsSecret }, { attempt: (c.attemptsMade ?? 0) + 1, maxAttempts: c.attempts ?? 6 }),
    })
  } else if (queueName === '{channels}-sync') {
    const core = {
      ...(await import('../../../../packages/core/src/sales-channels/sync.ts')),
      ...(await import('../../../../packages/core/src/sales-channels/connect.ts')),
      ...(await import('../../../../packages/core/src/meta-ads/sync.ts')),
      ...(await import('../../../../packages/core/src/meta-ads/connect.ts')),
    }
    const { storesWithChannelConnections, storesWithMetaAds } = await import('../../../../packages/db/src/index.ts')
    const q = queue('{channels}-sync')
    const deps = { fetch, secret: settingsSecret, ...core.channelApps(process.env), adminUrl, storefrontUrl }
    const adsDeps = { fetch, secret: settingsSecret, adminUrl, app: core.metaAdsApp(process.env) }
    run = async (c) => {
      const d = c.data as Record<string, never> & { storeId: string }
      if ('sweep' in d) {
        const stores = await storesWithChannelConnections(db)
        for (const storeId of stores)
          for (const provider of ['meta', 'google', 'openai'])
            await q.add('sync', { storeId, provider }, { jobId: `channel-sweep:${storeId}:${provider}`, removeOnComplete: true, removeOnFail: true })
        return { stores: stores.length }
      }
      if ('metaAdsSweep' in d) {
        const stores = await storesWithMetaAds(db)
        for (const storeId of stores)
          await q.add('meta-ads', { storeId, metaAds: true }, { jobId: `meta-ads-sweep:${storeId}:daily`, removeOnComplete: true, removeOnFail: true })
        return { stores: stores.length }
      }
      if ('metaAds' in d) return core.syncMetaAds(db as never, d.storeId, adsDeps as never)
      return core.syncChannelProvider(db as never, d.storeId, d.provider, deps as never)
    }
  } else if (queueName === '{back-in-stock}-restock') {
    run = async (c) => {
      process.env.WRS_CASE = JSON.stringify(c.data)
      return restockCase()
    }
  } else if (queueName === '{ai}-bulk-write') {
    // createAiBulkWriteWorker's processor (apps/worker/src/ai-bulk-write.ts); AI_PROVIDER=mock.
    const { runAiJob } = await import('../../../../packages/core/src/ai/bulk-write.ts')
    run = async (c) => {
      await runAiJob({ db: db as never, storeId: c.data.storeId, jobId: String(c.data.jobId), settingsSecret })
      return null
    }
  } else if (queueName === '{inbox}-ai-reply') {
    // createInboxAiReplyWorker's processor (apps/worker/src/inbox-ai-reply.ts); AI_PROVIDER=mock.
    const inbox = await import('../../../../packages/core/src/inbox/server.ts')
    run = async (c) => {
      const result = await inbox.runInboxAiReply({ db: db as never, job: c.data as never })
      if (result.done !== 'skipped') await inbox.publishInboxEvents(connection as never, result.events)
      return result.done === 'skipped' ? `skipped: ${result.why}` : result.done
    }
  } else if (queueName === '{ai}-purchase-documents') {
    // createPurchaseDocumentWorker's processor (apps/worker/src/purchase-documents.ts); AI_PROVIDER=mock.
    const { readPurchaseDocument } = await import('../../../../packages/core/src/ai/document-read.ts')
    run = async (c) => {
      await readPurchaseDocument({ db: db as never, storeId: c.data.storeId, documentId: String(c.data.documentId) })
      return null
    }
  } else if (queueName === '{apps}-events' || queueName === '{apps}-jobs') {
    // createAppEventWorker / createAppJobWorker (apps/worker/src/app-events.ts): the processor body
    // and, on a failure, the `failed` listener as BullMQ calls it (attemptsMade counted, the job's
    // `attempts`). The deps as the render step builds them. `failedReason` is a job failed without
    // running (a stall-out). Same output as worker-rs's `harness_case`: `{ result }` or
    // `{ error, listener }`, plus the worker-level log lines (`ms` as "<ms>", an Error as its message).
    const events = queueName === '{apps}-events'
    const app = await import('../../../worker/src/app-events.ts')
    const { dispatchAppEvent } = await import('../../../../packages/core/src/plugins/events.ts')
    const { logger } = await import('../../../../packages/observability/src/logger.ts')
    const WORKER_LINES = new Set(['app job done', 'app job failed', 'app event failure could not be recorded', 'app job failure handler failed'])
    const lines: unknown[] = []
    for (const level of ['info', 'warn'] as const) {
      const real = logger[level]
      logger[level] = (message, fields) => {
        if (!WORKER_LINES.has(message)) return real(message, fields)
        const shown: Record<string, unknown> = { ...fields }
        if (typeof shown.ms === 'number') shown.ms = '<ms>'
        if (shown.error instanceof Error) shown.error = shown.error.message
        lines.push([message, shown])
      }
    }
    const deps = app.appDeps(db as never, {
      settingsSecret,
      storefrontUrl: process.env.STOREFRONT_URL ?? 'http://localhost:3100',
      ...(events ? {} : { mediaProcess: queue('{media}-process') as never }),
    })
    run = async (c) => {
      const job = { data: c.data as never, attemptsMade: c.attemptsMade ?? 0, opts: { attempts: c.attempts } }
      let out: Record<string, unknown> = {}
      let error: Error | undefined = c.failedReason === undefined ? undefined : new Error(c.failedReason)
      if (!error) {
        try {
          out = { result: events ? await dispatchAppEvent(deps, job.data) : await app.runAppJob(deps, job) }
        } catch (err) {
          error = err instanceof Error ? err : new Error(String(err))
        }
      }
      if (error) {
        // BullMQ counts the attempt before it emits 'failed'.
        const failed = { ...job, attemptsMade: job.attemptsMade + 1 }
        const listener = events ? app.onAppEventFailed(deps, failed, error) : app.onAppJobFailed(deps, failed, error)
        if (listener) await listener
        out = { error: error.message, listener: listener ? 'ran' : 'skipped' }
      }
      return { ...out, log: lines.splice(0) }
    }
  } else throw new Error(`no queue ${queueName}`)
  const out: unknown[] = []
  for (const c of JSON.parse(process.env.WRS_CASE ?? '[]') as Case[]) {
    try {
      out.push(await run(c))
    } catch (err) {
      out.push({ error: err instanceof Error ? err.message : String(err) })
    }
  }
  for (const q of Object.values(queues)) await q.close()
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
    // A nudge (`{ storeId }`, case outbox-relay:nudge) relays only its store.
    const nudged = process.env.WRS_RELAY_STORE
    const storeIds = nudged ? [nudged] : await storesWithUndispatchedOutboxEvents(db)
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
  'outbox-relay:nudge': async () => sweeps['outbox-relay']?.(),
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
  // AI_PROVIDER=mock (run.py): the SDK's own fake model, no request leaves the machine.
  'review-summaries': async () =>
    (await import('../../../worker/src/review-summaries.ts')).createReviewSummarySweep(db).run(),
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
  'loyalty-points': loyaltyCase,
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
  // The same poll with the development provider (SENDER_EMAIL_PROVIDER=dev): offline identities.
  'sender-email-verify:dev': async () => {
    const { pollSenderEmails } = await import('../../../../packages/core/src/sender-email/service.ts')
    const { loadPlatformEmailEnv } = await import('../../../../packages/config/src/env.ts')
    const { platformEmailFromEnv } = await import('../../../../packages/core/src/sender-email/platform.ts')
    const platform = platformEmailFromEnv(loadPlatformEmailEnv(process.env))
    if (platform.identities.id !== 'dev') throw new Error('dev identities only')
    return pollSenderEmails(db, { identities: platform.identities, reservedDomains: platform.reservedDomains, log: (m) => console.error(m) })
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
  // The money sweeps (Rust hands their money moves to render/money.ts, which guards fetch the same
  // way): gateways reach the fake through their *_BASE_URL seams, couriers through /courier/<host>.
  'payment-fees': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/payment-fees.ts')).createPaymentFeeSync(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'refund-sync': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/refund-sync.ts')).createRefundSync(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'courier-charges': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/courier-charges.ts')).createCourierChargeSync(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'order-push': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/order-push.ts')).createOrderPusher(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'unpaid-order-expiry': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/payments-expiry.ts')).createUnpaidOrderExpiry(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'preorder-balance': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/preorder-balance.ts')).createPreorderBalanceJob(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' }).run()
  },
  'billing-sweep': async () => {
    guardMoneyFetch()
    return (await import('../../../worker/src/billing.ts'))
      .createBillingSweep(db, {
        salesStoreId: process.env.PLATFORM_SALES_STORE_ID || undefined,
        settingsSecret: process.env.SETTINGS_SECRET ?? '',
        storefrontUrl: process.env.STOREFRONT_URL || 'http://localhost:3100',
      })
      .run()
  },
}

/**
 * The money sweeps' guard: loopback calls (the gateways' *_BASE_URL fakes) pass, https://host/path
 * goes to the fake server's /courier/host/path, anything else throws (never a real service).
 */
function guardMoneyFetch() {
  const base = process.env.FAKE_HTTP_BASE
  if (!base?.startsWith('http://127.0.0.1:')) throw new Error('FAKE_HTTP_BASE is required')
  const real = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('http://127.0.0.1:')) return real(input as never, init)
    const m = /^https:\/\/([^/]+)(\/.*)?$/.exec(url)
    if (!m) throw new Error(`parity: refused a call to ${url}`)
    return real(`${base}/courier/${m[1]}${m[2] ?? ''}`, init)
  }) as typeof fetch
}

const QUEUE_OF: Record<string, string> = {
  'queue:notifications': '{notifications}-send',
  'queue:push': '{push}-send',
  'queue:mobile-push': '{push}-mobile',
  'queue:inbox-whatsapp-send': '{inbox}-whatsapp-send',
  'queue:pixels-order': '{pixels}-order',
  'queue:pixels-send': '{pixels}-send',
  'queue:channel-sync': '{channels}-sync',
  'queue:back-in-stock': '{back-in-stock}-restock',
  'queue:ai-bulk-write': '{ai}-bulk-write',
  'queue:inbox-ai-reply': '{inbox}-ai-reply',
  'queue:purchase-documents': '{ai}-purchase-documents',
  'queue:app-events': '{apps}-events',
  'queue:app-jobs': '{apps}-jobs',
}
const run = name?.startsWith('queue:')
  ? () => queueCase(QUEUE_OF[name] ?? '')
  : name?.startsWith('restock:')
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
