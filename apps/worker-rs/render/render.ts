/**
 * The TS render step for worker-rs (apps/worker-rs/docs/jobs.md, "Message rendering"). Rust does a
 * message job's database work and sends the request itself; the words and HTML stay in TS, so they
 * never drift from the admin previews: React Email templates (`renderEmail`) with the store's
 * branding and saved design applied exactly as `withEmailBrand` / `withEmailDesigns` apply them,
 * and the WhatsApp Graph payload (`buildPayload`).
 *
 * A long-lived child process of worker-rs (src/render.rs): one JSON request per line on stdin,
 * one JSON answer per line on stdout, matched by `id`. Requests:
 *   { id, op: 'email', storeId, template, data }    -> { id, ok, subject, html, text }
 *   { id, op: 'whatsapp', template, data, to, phone?, useTextMessages?, templateLanguage? } -> { id, ok, payload, body }
 *   { id, op: 'returnsLink', raw }                   -> { id, ok, show } (store.returns: show the returns link)
 *   { id, op: 'switchable' }                         -> { id, ok, templates } (messages a store can switch off)
 *   { id, op: 'composeReport', period, figures, adminUrl } -> { id, ok, report } (`composeReport`:
 *     the member report's words from the figures Rust read; period carries only labels)
 *   { id, op: 'appJob', storeId, pluginId, name, data? } -> { id, ok, ran } (`dispatchAppJob`: an
 *     app's job run here, in the plugin host, as the TS worker runs it)
 *   { id, op: 'emailExtras', storeId, orderId, template, storefrontUrl? }
 *                                                    -> { id, ok, links, attachments } (installed apps' links and
 *     files for one order email: `appEmailExtras` of apps/worker, the Affiliates invite and the GST
 *     invoices links / PDFs; file contents base64). The apps load on the first such request.
 *   { id, op: 'automationStep', storeId, runId }     -> { id, ok, nodes, parked } (`advanceRun` with the
 *     engine deps apps/worker/src/automations.ts builds: the run walked on from the node it stands on;
 *     parked = { status, nextAt (ms) | null } or null. worker-rs hands over what it does not run itself)
 *   { id, op: 'automationAlert', storeId, outboxId } -> { id, ok, alert } (an owner, gateway or
 *     contract alert row emailed, as the TS trigger worker does first)
 *   { id, op: 'automationSteps', steps }            -> { id, ok, steps } (an old automation's steps parsed)
 *   { id, op: 'automationFacts', storeId, cartId?, orderId?, productId?, name, storefrontUrl }
 *     -> { id, ok, merge, cart: { status, totalPaise, lines, totalLabel } | null, orderTotalPaise }
 *   { id, op: 'marketingEmail', storeId, messageId, to, customerId, subject, previewText, blocks, merge,
 *     cart?, utmCampaign, storefrontUrl } -> { id, ok, kind: 'email', subject, html, text, headers }
 *   { id, op: 'marketingWhatsapp', template, merge, phoneTo, useTextMessages, templateLanguage }
 *     -> { id, ok, body } (the old automations' messages built; worker-rs sends them)
 *   { id, op: 'marketingMessage', storeId, campaignId, messageId, to, customerId, name, storefrontUrl,
 *     phoneTo?, useTextMessages?, templateLanguage? } -> { id, ok, kind: 'email', subject, html, text,
 *     headers } | { kind: 'whatsapp', body } | { kind: 'skipped', error } (one campaign message built)
 * Queue workers worker-rs consumes but hands parts of to TS (apps/worker-rs/docs/jobs.md, Table 2):
 *   { id, op: 'notificationJob', data, attemptsMade } -> { id, ok, results, error?, data? } (a
 *     `{notifications}-send` job without an order, run by apps/worker's `notificationJobRunner`;
 *     `error` is the throw that makes BullMQ retry, `data` the job data it saved first)
 *   { id, op: 'giftCards', storeId, orderId }       -> { id, ok, issued, deliveries } (`fulfilGiftCardsForOrder`)
 *   { id, op: 'notificationDeliver', data }         -> { id, ok, results } (`deliverNotification` as the
 *     worker calls it, for an order message the Rust path refuses)
 *   { id, op: 'pushMessage', storeId, outboxId }    -> { id, ok, message } (`pushMessageForRow`: contract rows)
 *   { id, op: 'webPushRequest', endpoint, keys, payload } -> { id, ok, endpoint, headers, body } (the
 *     Web Push request `web-push` would send: VAPID JWT + aes128gcm body, base64; Rust sends it)
 *   { id, op: 'inboxTemplate', template, to?, useTextMessages?, templateLanguage? } -> { id, ok, valid,
 *     template?, body? } (`InboxTemplateSchema` and, with `to`, the exact `buildTemplatePayload` body)
 *   { id, op: 'pixelSend', data, attempt, maxAttempts } -> { id, ok, outcome } (`runPixelSendJob`)
 *   { id, op: 'channelSync', data }                 -> { id, ok, result } (`syncChannelProvider` / `syncMetaAds`)
 *   Outside calls of the last two go to WRS_OUTSIDE_FAKE (tests: the parity fake server) when set.
 *   { id, op: 'aiBulkWrite', storeId, jobId }       -> { id, ok } (`runAiJob`, `{ai}-bulk-write`)
 *   { id, op: 'purchaseDocument', storeId, documentId } -> { id, ok } (`readPurchaseDocument`)
 *   { id, op: 'inboxAiReply', data }                -> { id, ok, done, why?, events } (`runInboxAiReply`;
 *     events = [{ channel, message }], message the exact JSON.stringify(event) TS would publish)
 *   { id, op: 'reviewSummaries', storeId }          -> { id, ok, written } (the review-summaries sweep's
 *     `refreshStore` for one store, apps/worker/src/review-summaries.ts)
 *   { id, op: 'appEventRun', data }                 -> { id, ok, result } (`{apps}-events`: `dispatchAppEvent`
 *     with the deps `createAppEventWorker` builds; result = { ran: [pluginId...] })
 *   { id, op: 'appEventFailed', data, reason }      -> { id, ok } (`recordAppEventFailure`, the worker's
 *     'failed' handler after the last attempt; worker-rs decides `isFinalJobFailure`)
 *   { id, op: 'appJobRun', data }                   -> { id, ok, result } (`{apps}-jobs`: `dispatchAppJob` with
 *     the deps `createAppJobWorker` builds, the media-process queue included; result = { ran })
 *   { id, op: 'appJobFailed', data, reason }        -> { id, ok, result } (`dispatchAppJobFailure`)
 *   The AI SDK picks its provider from env as in TS (AI_PROVIDER, the gateway keys).
 *   { id, op: 'storagePut', storeId, key, file, contentType } / { id, op: 'storageDelete', storeId, key }
 *     -> { id, ok } (render/storage.ts: the store's own storage, for the store export's zip)
 * Money steps of the money sweeps (render/money.ts: `money:unpaidExpire`, `money:draftRecover`,
 *   `money:manualFollowUp`, `money:codSweep`, `money:payOnline`, `money:balanceRequest`, `money:balanceExpire`,
 *   `money:orderPush`, `money:savedOrders`, `money:billing`): the exact TS core call, so stock, money and
 *   order status are written by the same code as the TS worker.
 * An error answers { id, ok: false, error }. Reads DATABASE_URL (the store's look and designs).
 */
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { storeEmailBrand } from '../../../packages/core/src/notifications/email-brand.ts'
import { savedTemplateDesign } from '../../../packages/core/src/notifications/email-template-design.ts'
import { MESSAGE_CATALOGUE, messageSwitchable } from '../../../packages/core/src/notifications/messages.ts'
import { parseReturnPolicy } from '../../../packages/core/src/returns/policy.ts'
import { createDb, withStore } from '../../../packages/db/src/index.ts'
import { renderEmail } from '../../../packages/notifications/src/templates/index.ts'
import { designableTemplate } from '../../../packages/notifications/src/templates/internal.ts'
import type { TemplateData, TemplateId } from '../../../packages/notifications/src/types.ts'
import { buildPayload } from '../../../packages/notifications-whatsapp/src/whatsapp.ts'
import { moneyOp } from './money.ts'
import { storageOp } from './storage.ts'

// The parity harness only (tools/parity, the automation cases): the clock stands at WRS_NOW, as
// worker-rs and the TS side read it, so a run TS walks here writes the same times.
if (process.env.WRS_FREEZE_DATE === '1' && process.env.WRS_NOW) {
  const frozen = Date.parse(process.env.WRS_NOW)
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

// As apps/worker/src/index.ts: local storage resolves relative to the admin app (the purchase
// documents and writer photos are read from there), unless the env names another folder.
process.env.LOCAL_UPLOAD_ROOT ??= resolve(import.meta.dir, '../../admin')

const url = process.env.DATABASE_URL
if (!url) throw new Error('render step: DATABASE_URL is required')
const db = createDb(url, { max: 2 })

type Request = {
  id: number
  op: 'email' | 'whatsapp' | 'switchable' | 'returnsLink' | 'emailExtras' | 'appJob' | 'composeReport' | 'automationStep' | 'automationAlert' | 'marketingMessage' | 'automationSteps' | 'automationFacts' | 'marketingEmail' | 'marketingWhatsapp' | 'notificationJob' | 'giftCards' | 'notificationDeliver' | 'pushMessage' | 'webPushRequest' | 'inboxTemplate' | 'pixelSend' | 'channelSync' | 'aiBulkWrite' | 'purchaseDocument' | 'inboxAiReply' | 'reviewSummaries' | 'appEventRun' | 'appEventFailed' | 'appJobRun' | 'appJobFailed' | 'storagePut' | 'storageDelete'
  runId?: string
  outboxId?: string
  period?: unknown
  figures?: unknown
  adminUrl?: string
  pluginId?: string
  name?: string
  raw?: unknown
  orderId?: string
  storefrontUrl?: string
  storeId?: string
  template?: TemplateId
  data?: TemplateData
  to?: string
  phone?: string
  useTextMessages?: boolean
  templateLanguage?: string
}

/** The email as the store's channel would send it: brand first, then the saved design. */
async function email(storeId: string, template: TemplateId, data: TemplateData) {
  return withStore(db, storeId, async (tx) => {
    let d = data
    // withEmailBrand: a caller that set `brand` keeps its own.
    if (!d.brand) d = { ...d, brand: await storeEmailBrand(tx, storeId) }
    // withEmailDesigns: only designable emails, only when the caller set no design; a broken
    // or unreadable design sends the built-in layout.
    if (d.design === undefined && designableTemplate(template)) {
      const design = await savedTemplateDesign(tx, storeId, template).catch(() => null)
      if (design) d = { ...d, design }
    }
    return renderEmail(template, d)
  })
}

/**
 * `appEmailExtras(db, opts, storeId)(input)` exactly as the TS notification worker runs it. The
 * worker's module (and with it every app) is imported on first use only, so plain renders stay light.
 */
async function emailExtras(req: Request) {
  if (!req.storeId || !req.orderId || !req.template) throw new Error('storeId, orderId and template are required')
  const { appEmailExtras } = await import('../../worker/src/app-events.ts')
  const extras = appEmailExtras(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '', storefrontUrl: req.storefrontUrl }, req.storeId)
  const out = await extras({ orderId: req.orderId, template: req.template })
  return {
    ok: true,
    links: out.links,
    attachments: out.attachments.map((f) => ({
      filename: f.filename,
      contentType: f.contentType,
      content: Buffer.from(f.content as Uint8Array).toString('base64'),
    })),
  }
}

async function appJob(req: Request) {
  if (!req.storeId || !req.pluginId || !req.name) throw new Error('storeId, pluginId and name are required')
  const { dispatchAppJob } = await import('../../../packages/core/src/plugins/events.ts')
  const { appDeps } = await import('../../worker/src/app-events.ts')
  const deps = appDeps(db, { settingsSecret: process.env.SETTINGS_SECRET ?? '' })
  const { ran } = await dispatchAppJob(deps, { storeId: req.storeId, pluginId: req.pluginId, name: req.name, data: (req.data ?? {}) as never })
  return { ok: true, ran }
}

/**
 * The Automations engine as `createAutomationsWorker` (apps/worker/src/automations.ts) builds it:
 * built-in actions with the HTTP action's caps in Redis, installed apps' actions, Growth's exits.
 * Loaded on the first automation request only.
 */
let engine: Promise<{ deps: unknown; advanceRun: (...a: never[]) => Promise<unknown>; alerts: ((...a: never[]) => Promise<boolean>)[] }> | null = null

function automationEngine() {
  engine ??= (async () => {
    const server = await import('../../../packages/core/src/automations/server.ts')
    const { growthExitCheck } = await import('../../../packages/core/src/marketing/growth-engine.ts')
    const { storeAppContext } = await import('../../../packages/core/src/plugins/events.ts')
    const { createRedisRateLimitStore } = await import('../../../packages/core/src/rate-limit/redis-store.ts')
    const { createRedisConcurrencyStore } = await import('../../../packages/core/src/rate-limit/concurrency.ts')
    const { getRegistries } = await import('../../../packages/core/src/plugins/registries.ts')
    const { appDeps } = await import('../../worker/src/app-events.ts')
    // A plain import is what the bundled render step embeds (render/build.ts resolves it from
    // apps/worker); `bun render.ts` cannot resolve it from here, so it falls back to packages/queue's.
    const IORedis = (await import('ioredis')
      .then((m) => m.default)
      .catch(async () => {
        const { createRequire } = await import('node:module')
        return createRequire(new URL('../../../packages/queue/package.json', import.meta.url))('ioredis')
      })) as typeof import('ioredis').default
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const settingsSecret = process.env.SETTINGS_SECRET ?? ''
    const storefrontUrl = process.env.STOREFRONT_URL ?? ''
    server.registerBuiltinActions({
      settingsSecret,
      storefrontUrl,
      rateLimit: createRedisRateLimitStore(connection as never),
      concurrency: createRedisConcurrencyStore(connection as never),
    })
    const apps = appDeps(db, { settingsSecret, storefrontUrl })
    const deps = {
      evaluate: server.evaluateRules,
      loadSubject: server.loadSubjectData,
      resolveAction: server.actionResolver({
        plugins: getRegistries().plugins,
        pluginContext: (storeId: string, pluginId: string) => storeAppContext(apps, storeId, `automation:${pluginId}`),
      }),
      exitCheck: growthExitCheck,
      log: (m: string) => process.stderr.write(`${m}\n`),
    }
    const opts = { settingsSecret, storefrontUrl, adminUrl: process.env.ADMIN_URL ?? '' }
    const alerts = [server.deliverOwnerAlertRow, server.deliverGatewayAlertRow, server.deliverContractAlertRow].map(
      (f) => (job: never) => f(db, job, opts as never),
    )
    return { deps, advanceRun: server.advanceRun as never, alerts: alerts as never }
  })()
  return engine
}

async function automationStep(req: Request) {
  if (!req.storeId || !req.runId) throw new Error('storeId and runId are required')
  const e = await automationEngine()
  const r = (await e.advanceRun(db as never, req.storeId as never, req.runId as never, e.deps as never)) as {
    nodes: number
    parked: { status: string; nextAt: Date | null } | null
  }
  const parked = r.parked ? { status: r.parked.status, nextAt: r.parked.nextAt ? r.parked.nextAt.getTime() : null } : null
  return { ok: true, nodes: r.nodes, parked }
}

async function automationAlert(req: Request) {
  if (!req.storeId || !req.outboxId) throw new Error('storeId and outboxId are required')
  const e = await automationEngine()
  const job = { storeId: req.storeId, outboxId: req.outboxId } as never
  for (const deliver of e.alerts) if (await deliver(job)) return { ok: true, alert: true }
  return { ok: true, alert: false }
}

/** `parseAutomationSteps`: the old automation's steps as zod reads them, defaults filled. */
async function automationSteps(req: Request & Record<string, unknown>) {
  const { parseAutomationSteps } = await import('../../../packages/core/src/marketing/automation-steps.ts')
  return { ok: true, steps: parseAutomationSteps(req.steps) }
}

/**
 * One due run's facts as `processDueRuns` reads them: the merge values (name, store, shop and
 * checkout links, cart total, order number, the viewed product), the cart (`cartFacts`) and the
 * order's total. Reads only.
 */
async function automationFacts(req: Request & Record<string, unknown>) {
  const storeId = req.storeId
  if (!storeId) throw new Error('storeId is required')
  const { cartFacts } = await import('../../../packages/core/src/marketing/automations.ts')
  const { recoveryUrl } = await import('../../../packages/core/src/cart/abandoned.ts')
  const { browseProductFacts } = await import('../../../packages/core/src/marketing/browse.ts')
  const send = await import('../../../packages/core/src/marketing/send.ts')
  const { formatMoney } = await import('../../../packages/money/src/index.ts')
  const { sql } = await import('drizzle-orm')
  const storefrontUrl = (req.storefrontUrl as string | undefined) ?? ''
  const secret = process.env.SETTINGS_SECRET ?? ''
  const cartId = req.cartId as string | null | undefined
  const orderId = req.orderId as string | null | undefined
  const productId = req.productId as string | null | undefined
  const name = (req.name as string | null | undefined) ?? null
  return withStore(db, storeId as never, async (tx) => {
    const sender = await send.storeSender(tx as never, storeId)
    const cartInfo = cartId ? await cartFacts(tx as never, cartId) : null
    const [o] = orderId
      ? ((await tx.execute(sql`select total_paise as "totalPaise", number from "order" where id = ${orderId}`)) as unknown as { totalPaise: number; number: number }[])
      : []
    const merge = {
      first_name: send.firstName(name),
      name: name ?? '',
      store_name: sender.storeName,
      shop_url: storefrontUrl,
      checkout_url: cartId ? recoveryUrl(cartId, secret, storefrontUrl) : storefrontUrl,
      cart_total: cartInfo ? formatMoney(cartInfo.totalPaise) : o ? formatMoney(o.totalPaise) : '',
      order_number: o ? `#${o.number}` : '',
      ...(productId ? await browseProductFacts(tx as never, productId, storefrontUrl) : {}),
    }
    return {
      ok: true,
      merge,
      cart: cartInfo ? { ...cartInfo, totalLabel: formatMoney(cartInfo.totalPaise) } : null,
      orderTotalPaise: o ? o.totalPaise : null,
    }
  })
}

/**
 * One automation email as `sendMarketingEmail` builds it (`prepareMarketingEmail`), nothing sent:
 * subject merge tags applied, blocks with the cart, open pixel, tracked links, unsubscribe link and
 * headers. Rust checked consent; `skipped` if the customer's consent went meanwhile.
 */
async function marketingEmail(req: Request & Record<string, unknown>) {
  const storeId = req.storeId
  if (!storeId || !req.messageId || !req.to) throw new Error('storeId, messageId and to are required')
  const send = await import('../../../packages/core/src/marketing/send.ts')
  const { applyMergeTags } = await import('../../../packages/core/src/marketing/email.ts')
  const merge = req.merge as never
  const deps = { settingsSecret: process.env.SETTINGS_SECRET ?? '', storefrontUrl: (req.storefrontUrl as string | undefined) ?? '' } as never
  return withStore(db, storeId as never, async (tx) => {
    const sender = await send.storeSender(tx as never, storeId)
    const p = await send.prepareMarketingEmail(tx as never, storeId, deps, sender, {
      messageId: req.messageId as string,
      to: req.to as string,
      customerId: (req.customerId as string | null | undefined) ?? null,
      subject: applyMergeTags((req.subject as string | undefined) ?? '', merge),
      previewText: (req.previewText as string | undefined) ?? '',
      blocks: req.blocks as never,
      merge,
      cart: (req.cart as never) ?? undefined,
      utmCampaign: (req.utmCampaign as string | undefined) ?? '',
    })
    if (p.kind === 'skipped' || p.message.kind !== 'email') return { ok: true, kind: 'skipped' }
    const m = p.message
    return { ok: true, kind: 'email', subject: m.subject, html: m.html, text: m.text, headers: m.headers ?? [] }
  })
}

/** One automation WhatsApp template (`prepareMarketingWhatsapp` + `buildTemplatePayload`): the body. */
async function marketingWhatsapp(req: Request & Record<string, unknown>) {
  const { applyMergeTags } = await import('../../../packages/core/src/marketing/email.ts')
  const { buildTemplatePayload } = await import('../../../packages/notifications-whatsapp/src/whatsapp.ts')
  const t = req.template as { name: string; language: string; variables: string[] }
  const template = { name: t.name, language: t.language, variables: t.variables.map((v) => applyMergeTags(v, req.merge as never)) }
  const config = { useTextMessages: req.useTextMessages ?? false, templateLanguage: req.templateLanguage ?? 'en' } as never
  return { ok: true, body: JSON.stringify(buildTemplatePayload(config, template, (req.phoneTo as string | undefined) ?? '')) }
}

/**
 * One campaign message as `sendCampaignBatch` builds it, nothing sent: the email
 * (`prepareMarketingEmail`: merge tags, blocks or the visual design, open pixel, tracked links with
 * UTM tags, unsubscribe link and List-Unsubscribe headers) or the WhatsApp template body
 * (`prepareMarketingWhatsapp` + `buildTemplatePayload`, the exact string the channel posts).
 * Rust checked consent first; a message whose consent went meanwhile answers `skipped` and Rust
 * records it (this step never writes the row Rust holds).
 */
async function marketingMessage(req: Request & Record<string, unknown>) {
  const storeId = req.storeId
  const campaignId = req.campaignId as string | undefined
  const messageId = req.messageId as string | undefined
  if (!storeId || !campaignId || !messageId || !req.to) throw new Error('storeId, campaignId, messageId and to are required')
  const { getCampaign } = await import('../../../packages/core/src/marketing/campaigns.ts')
  const send = await import('../../../packages/core/src/marketing/send.ts')
  const { applyMergeTags, parseEmailBlocks } = await import('../../../packages/core/src/marketing/email.ts')
  const { designHtmlOf } = await import('../../../packages/core/src/marketing/email-design.ts')
  const { utmName } = await import('../../../packages/core/src/marketing/campaign-input.ts')
  const { buildTemplatePayload } = await import('../../../packages/notifications-whatsapp/src/whatsapp.ts')
  const { hasMarketingConsent } = await import('../../../packages/core/src/privacy/client.ts')
  const { sql } = await import('drizzle-orm')
  const storefrontUrl = (req.storefrontUrl as string | undefined) ?? ''
  const customerId = (req.customerId as string | null | undefined) ?? null
  const name = (req.name as string | null | undefined) ?? null
  const deps = { settingsSecret: process.env.SETTINGS_SECRET ?? '', storefrontUrl } as never
  return withStore(db, storeId as never, async (tx) => {
    const c = await getCampaign(tx as never, campaignId)
    if (!c) throw new Error('campaign not found')
    const sender = await send.storeSender(tx as never, storeId)
    const merge = { first_name: send.firstName(name), name: name ?? '', store_name: sender.storeName, shop_url: storefrontUrl }
    // `mayMarket` read here without its write: Rust holds the message row and records a skip itself.
    const flags = customerId
      ? ((await tx.execute(
          sql`select accepts_marketing as "acceptsMarketing", accepts_whatsapp as "acceptsWhatsapp", accepts_sms as "acceptsSms", unsubscribed_at as "unsubscribedAt", anonymised_at as "anonymisedAt" from customer where id = ${customerId}`,
        )) as unknown as Record<string, unknown>[])[0]
      : undefined
    if (!hasMarketingConsent(flags as never, c.kind === 'email' ? 'email' : 'whatsapp')) return { ok: true, kind: 'skipped', error: 'no_consent' }
    if (c.kind === 'email') {
      const p = await send.prepareMarketingEmail(tx as never, storeId, deps, sender, {
        messageId,
        to: req.to as string,
        customerId,
        subject: applyMergeTags(c.subject, merge),
        previewText: c.previewText,
        blocks: parseEmailBlocks(c.blocks),
        designHtml: designHtmlOf(c as never),
        merge,
        utmCampaign: utmName(c.name),
      })
      if (p.kind === 'skipped' || p.message.kind !== 'email') return { ok: true, kind: 'skipped', error: p.kind === 'skipped' && !p.result.ok ? p.result.error : '' }
      const m = p.message
      return { ok: true, kind: 'email', subject: m.subject, html: m.html, text: m.text, headers: m.headers ?? [] }
    }
    const p = await send.prepareMarketingWhatsapp(
      tx as never,
      { messageId, to: req.to as string, customerId, template: c.whatsapp as never, merge },
      applyMergeTags,
    )
    if (p.kind === 'skipped' || p.message.kind !== 'whatsapp_template') return { ok: true, kind: 'skipped', error: p.kind === 'skipped' && !p.result.ok ? p.result.error : '' }
    const config = { useTextMessages: req.useTextMessages ?? false, templateLanguage: req.templateLanguage ?? 'en' } as never
    const payload = buildTemplatePayload(config, p.message.template, (req.phoneTo as string | undefined) ?? '')
    return { ok: true, kind: 'whatsapp', body: JSON.stringify(payload) }
  })
}

// ---- Queue workers' TS parts (worker-rs consumes the queue, these run here) -----------------

/** `fetch`, or the parity fake server when WRS_OUTSIDE_FAKE is set: https://host/path -> <fake>/outside/host/path. */
const realFetch = globalThis.fetch
function outsideFetch(): typeof fetch {
  const fake = process.env.WRS_OUTSIDE_FAKE
  if (!fake) return fetch
  if (!fake.startsWith('http://127.0.0.1:')) throw new Error('WRS_OUTSIDE_FAKE must be a local fake server')
  return ((input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (u.hostname === '127.0.0.1') return realFetch(input as never, init)
    return realFetch(`${fake}/outside/${u.host}${u.pathname}${u.search}`, init)
  }) as typeof fetch
}
// Parity runs: every outside address any TS step reaches goes to the fake server, never the internet.
if (process.env.WRS_OUTSIDE_FAKE) globalThis.fetch = outsideFetch()

const workerOpts = () => ({
  settingsSecret: process.env.SETTINGS_SECRET ?? '',
  storefrontUrl: process.env.STOREFRONT_URL || undefined,
  adminUrl: process.env.ADMIN_URL || undefined,
})

async function notificationJob(req: Request & Record<string, unknown>) {
  const { notificationJobRunner } = await import('../../worker/src/notifications.ts')
  let data = req.data as never
  let saved: unknown
  const job = {
    data,
    attemptsMade: Number(req.attemptsMade ?? 0),
    updateData: async (d: never) => {
      data = d
      saved = d
      job.data = d
    },
  }
  try {
    const results = await notificationJobRunner(db, workerOpts())(job)
    return { ok: true, results, ...(saved === undefined ? {} : { data: saved }) }
  } catch (err) {
    return { ok: true, results: [], error: err instanceof Error ? err.message : String(err), ...(saved === undefined ? {} : { data: saved }) }
  }
}

async function giftCards(req: Request) {
  if (!req.storeId || !req.orderId) throw new Error('storeId and orderId are required')
  const { fulfilGiftCardsForOrder } = await import('../../../packages/core/src/gift-cards/service.ts')
  const { registriesForStore } = await import('../../../packages/core/src/plugins/registries.ts')
  const storeId = req.storeId
  const orderId = req.orderId
  const r = await withStore(db, storeId, async (tx) =>
    fulfilGiftCardsForOrder({ storeId, tx } as never, orderId, {
      registry: (await registriesForStore(tx as never, storeId)).notifications,
      secret: process.env.SETTINGS_SECRET ?? '',
    }),
  )
  return { ok: true, issued: r.issued, deliveries: r.deliveries }
}

async function notificationDeliver(req: Request & Record<string, unknown>) {
  const d = req.data as Record<string, unknown> & { storeId: string; orderId: string; template: string }
  const { deliverNotification } = await import('../../../packages/core/src/notifications/deliver.ts')
  const { registriesForStore } = await import('../../../packages/core/src/plugins/registries.ts')
  const { appEmailExtras } = await import('../../worker/src/app-events.ts')
  const opts = workerOpts()
  const results = await withStore(db, d.storeId, async (tx) =>
    deliverNotification(
      { storeId: d.storeId, tx } as never,
      { orderId: d.orderId, template: d.template as never, returnId: d.returnId as never, refundId: d.refundId as never, shipmentId: d.shipmentId as never },
      {
        registry: (await registriesForStore(tx as never, d.storeId)).notifications,
        settingsSecret: opts.settingsSecret,
        storefrontUrl: opts.storefrontUrl,
        extras: appEmailExtras(db as never, opts, d.storeId),
        data: d.custom ? ({ custom: d.custom } as never) : undefined,
        requires: d.requires as never,
        resend: d.key !== undefined,
      },
    ),
  )
  return { ok: true, results }
}

async function pushMessage(req: Request) {
  if (!req.storeId || !req.outboxId) throw new Error('storeId and outboxId are required')
  const { pushMessageForRow } = await import('../../../packages/core/src/push/messages.ts')
  const outboxId = req.outboxId
  const message = await withStore(db, req.storeId, (tx) => pushMessageForRow(tx as never, outboxId))
  return { ok: true, message: message ?? null }
}

/** How long a push service keeps an undelivered push (apps/worker/src/push.ts TTL_SECONDS). */
const PUSH_TTL_SECONDS = 6 * 60 * 60

async function webPushRequest(req: Request & Record<string, unknown>) {
  // `web-push` is apps/worker's dependency (the TS push worker's sender), resolved from there. The
  // plain import is what the bundled render step embeds (render/build.ts); the script falls back.
  const webpush = (
    await import('web-push').catch(
      () => import(Bun.resolveSync('web-push', new URL('../../worker/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))),
    )
  ).default as typeof import('web-push')
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) throw new Error('VAPID keys are not set')
  const keys = req.keys as { p256dh: string; auth: string }
  const r = webpush.generateRequestDetails({ endpoint: req.endpoint as string, keys }, req.payload as string, {
    vapidDetails: { publicKey, privateKey, subject: process.env.VAPID_SUBJECT ?? 'mailto:support@koomerce.app' },
    TTL: PUSH_TTL_SECONDS,
    urgency: 'high',
  })
  const body = r.body ? Buffer.from(r.body as Uint8Array).toString('base64') : ''
  return { ok: true, endpoint: r.endpoint, headers: r.headers, body }
}

async function inboxTemplate(req: Request & Record<string, unknown>) {
  const { InboxTemplateSchema } = await import('../../../packages/core/src/inbox/whatsapp-template-fill.ts')
  const { buildTemplatePayload } = await import('../../../packages/notifications-whatsapp/src/whatsapp.ts')
  const parsed = InboxTemplateSchema.safeParse(req.template)
  if (!parsed.success) return { ok: true, valid: false }
  if (typeof req.to !== 'string') return { ok: true, valid: true, template: parsed.data }
  const config = { useTextMessages: req.useTextMessages ?? false, templateLanguage: req.templateLanguage ?? 'en' } as never
  return { ok: true, valid: true, template: parsed.data, body: JSON.stringify(buildTemplatePayload(config, parsed.data as never, req.to)) }
}

async function pixelSend(req: Request & Record<string, unknown>) {
  const { runPixelSendJob } = await import('../../../packages/core/src/pixels/send.ts')
  const outcome = await runPixelSendJob(
    db as never,
    req.data as never,
    { settingsSecret: process.env.SETTINGS_SECRET ?? '', fetch: outsideFetch() as never },
    { attempt: Number(req.attempt ?? 1), maxAttempts: Number(req.maxAttempts ?? 1) },
  )
  return { ok: true, outcome }
}

async function channelSync(req: Request & Record<string, unknown>) {
  const d = req.data as { storeId: string; provider?: string; metaAds?: boolean }
  const core = {
    ...(await import('../../../packages/core/src/sales-channels/sync.ts')),
    ...(await import('../../../packages/core/src/sales-channels/connect.ts')),
    ...(await import('../../../packages/core/src/meta-ads/sync.ts')),
    ...(await import('../../../packages/core/src/meta-ads/connect.ts')),
  }
  const f = outsideFetch()
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const adminUrl = process.env.ADMIN_URL ?? ''
  if (d.metaAds) {
    const result = await core.syncMetaAds(db as never, d.storeId, { fetch: f, secret: settingsSecret, adminUrl, app: core.metaAdsApp(process.env) } as never)
    return { ok: true, result }
  }
  const deps = { fetch: f, secret: settingsSecret, ...core.channelApps(process.env), adminUrl, storefrontUrl: process.env.STOREFRONT_URL ?? '' }
  const result = await core.syncChannelProvider(db as never, d.storeId, d.provider as never, deps as never)
  return { ok: true, result }
}

/** `createAiBulkWriteWorker`'s processor body: one bulk AI run worked through. */
async function aiBulkWrite(req: Request & { jobId?: string }) {
  const { runAiJob } = await import('../../../packages/core/src/ai/bulk-write.ts')
  if (!req.storeId || !req.jobId) throw new Error('storeId and jobId are required')
  await runAiJob({ db: db as never, storeId: req.storeId, jobId: req.jobId, settingsSecret: process.env.SETTINGS_SECRET ?? '' })
  return { ok: true }
}

/** `createPurchaseDocumentWorker`'s processor body: one uploaded bill read. */
async function purchaseDocument(req: Request & { documentId?: string }) {
  const { readPurchaseDocument } = await import('../../../packages/core/src/ai/document-read.ts')
  if (!req.storeId || !req.documentId) throw new Error('storeId and documentId are required')
  await readPurchaseDocument({ db: db as never, storeId: req.storeId, documentId: req.documentId })
  return { ok: true }
}

/**
 * `createInboxAiReplyWorker`'s processor body up to the publish: the run's outcome, and its
 * events as the strings `publishInboxEvents` would send (worker-rs publishes them).
 */
async function inboxAiReply(req: Request) {
  const { runInboxAiReply } = await import('../../../packages/core/src/inbox/ai-agent.ts')
  const result = await runInboxAiReply({ db: db as never, job: req.data as never })
  if (result.done === 'skipped') return { ok: true, done: result.done, why: result.why, events: [] }
  return { ok: true, done: result.done, events: result.events.map((e) => ({ channel: e.channel, message: JSON.stringify(e.event) })) }
}

/** The review-summaries sweep's body for one store (`refreshStore`): how many summaries it wrote. */
async function reviewSummaries(req: Request) {
  const { refreshStore } = await import('../../worker/src/review-summaries.ts')
  if (!req.storeId) throw new Error('storeId is required')
  return { ok: true, written: await refreshStore(db as never, req.storeId) }
}

/**
 * The deps of the two app queues exactly as apps/worker/src/index.ts passes them: the settings
 * secret and STOREFRONT_URL (loadEnv's default when unset), plus for `{apps}-jobs` the media-process
 * queue (the Shopify importer queues the images it stores). Made once, on the first app-queue request.
 */
let appQueueDeps: Promise<{ events: unknown; jobs: unknown }> | null = null

function appQueues() {
  appQueueDeps ??= (async () => {
    const { appDeps } = await import('../../worker/src/app-events.ts')
    const { mediaProcessQueue } = await import('../../../packages/queue/src/index.ts')
    const settingsSecret = process.env.SETTINGS_SECRET ?? ''
    const storefrontUrl = process.env.STOREFRONT_URL ?? 'http://localhost:3100'
    const mediaProcess = mediaProcessQueue(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379')
    return {
      events: appDeps(db, { settingsSecret, storefrontUrl }),
      jobs: appDeps(db, { settingsSecret, storefrontUrl, mediaProcess }),
    }
  })()
  return appQueueDeps
}

/** `createAppEventWorker`'s processor: the installed apps' hooks for one event. */
async function appEventRun(req: Request) {
  const { dispatchAppEvent } = await import('../../../packages/core/src/plugins/events.ts')
  const { events } = await appQueues()
  return { ok: true, result: await dispatchAppEvent(events as never, req.data as never) }
}

/** `createAppEventWorker`'s 'failed' handler body (worker-rs checked the failure is final). */
async function appEventFailed(req: Request & { reason?: string }) {
  const { recordAppEventFailure } = await import('../../../packages/core/src/plugins/events.ts')
  const { events } = await appQueues()
  await recordAppEventFailure(events as never, req.data as never, req.reason ?? 'failed')
  return { ok: true }
}

/** `createAppJobWorker`'s processor body: one app job (the run line is logged by worker-rs). */
async function appJobRun(req: Request) {
  const { dispatchAppJob } = await import('../../../packages/core/src/plugins/events.ts')
  const { jobs } = await appQueues()
  return { ok: true, result: await dispatchAppJob(jobs as never, req.data as never) }
}

/** `createAppJobWorker`'s 'failed' handler body: the app's `jobFailed` handler. */
async function appJobFailed(req: Request & { reason?: string }) {
  const { dispatchAppJobFailure } = await import('../../../packages/core/src/plugins/events.ts')
  const { jobs } = await appQueues()
  return { ok: true, result: await dispatchAppJobFailure(jobs as never, req.data as never, req.reason ?? 'failed') }
}

async function composeReportOp(req: Request) {
  const { composeReport } = await import('../../../packages/core/src/member-account/report-compose.ts')
  return { ok: true, report: composeReport(req.period as never, req.figures as never, req.adminUrl ?? '') }
}

async function answer(req: Request): Promise<Record<string, unknown>> {
  // The money sweeps' TS steps (money.ts): one store or order through the TS core function.
  if (String(req.op).startsWith('money:')) return moneyOp(db, req as never)
  if (req.op === 'composeReport') return composeReportOp(req)
  if (req.op === 'emailExtras') return emailExtras(req)
  if (req.op === 'appJob') return appJob(req)
  if (req.op === 'automationStep') return automationStep(req)
  if (req.op === 'automationAlert') return automationAlert(req)
  if (req.op === 'automationSteps') return automationSteps(req as never)
  if (req.op === 'automationFacts') return automationFacts(req as never)
  if (req.op === 'marketingEmail') return marketingEmail(req as never)
  if (req.op === 'marketingWhatsapp') return marketingWhatsapp(req as never)
  if (req.op === 'marketingMessage') return marketingMessage(req as never)
  if (req.op === 'notificationJob') return notificationJob(req as never)
  if (req.op === 'giftCards') return giftCards(req)
  if (req.op === 'notificationDeliver') return notificationDeliver(req as never)
  if (req.op === 'pushMessage') return pushMessage(req)
  if (req.op === 'webPushRequest') return webPushRequest(req as never)
  if (req.op === 'inboxTemplate') return inboxTemplate(req as never)
  if (req.op === 'pixelSend') return pixelSend(req as never)
  if (req.op === 'channelSync') return channelSync(req as never)
  if (req.op === 'aiBulkWrite') return aiBulkWrite(req)
  if (req.op === 'purchaseDocument') return purchaseDocument(req)
  if (req.op === 'inboxAiReply') return inboxAiReply(req)
  if (req.op === 'reviewSummaries') return reviewSummaries(req)
  if (req.op === 'appEventRun') return appEventRun(req)
  if (req.op === 'appEventFailed') return appEventFailed(req)
  if (req.op === 'appJobRun') return appJobRun(req)
  if (req.op === 'appJobFailed') return appJobFailed(req)
  if (req.op === 'storagePut' || req.op === 'storageDelete') return storageOp(db, req as never)
  if (req.op === 'switchable') {
    return { ok: true, templates: MESSAGE_CATALOGUE.map((m) => m.id).filter((id) => messageSwitchable(id)) }
  }
  // The returns policy's zod schema stays in TS (many nested rules): only whether the order
  // emails show the "Return or claim" link (`buildTemplateData`).
  if (req.op === 'returnsLink') {
    const p = parseReturnPolicy(req.raw)
    return { ok: true, show: p.enabled && p.showLink !== false }
  }
  if (!req.template || !req.data) throw new Error('template and data are required')
  // A platform channel's own send (`SesChannel.send`): the template as is, no store brand or design.
  if (req.op === 'emailPlain') {
    const body = await renderEmail(req.template, req.data)
    return { ok: true, subject: body.subject, html: body.html, text: body.text }
  }
  if (req.op === 'email') {
    if (!req.storeId) throw new Error('storeId is required')
    const body = await email(req.storeId, req.template, req.data)
    return { ok: true, subject: body.subject, html: body.html, text: body.text }
  }
  if (req.op === 'whatsapp') {
    const config = {
      useTextMessages: req.useTextMessages ?? false,
      templateLanguage: req.templateLanguage ?? 'en',
    } as Parameters<typeof buildPayload>[0]
    const message = { to: { phone: req.phone ?? req.to }, template: req.template, data: req.data }
    const payload = buildPayload(config, message as never, req.to ?? '')
    // `body` is the exact string WhatsappChannel posts (JSON.stringify), so Rust sends the same bytes.
    return { ok: true, payload, body: JSON.stringify(payload) }
  }
  throw new Error(`unknown op ${String(req.op)}`)
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  let req: Request
  try {
    req = JSON.parse(line) as Request
  } catch {
    process.stdout.write(`${JSON.stringify({ id: -1, ok: false, error: 'bad request line' })}\n`)
    return
  }
  answer(req)
    .then((out) => process.stdout.write(`${JSON.stringify({ id: req.id, ...out })}\n`))
    .catch((err: unknown) =>
      process.stdout.write(
        `${JSON.stringify({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })}\n`,
      ),
    )
})
rl.on('close', () => {
  db.$client.end().finally(() => process.exit(0))
})
