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
 * An error answers { id, ok: false, error }. Reads DATABASE_URL (the store's look and designs).
 */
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

const url = process.env.DATABASE_URL
if (!url) throw new Error('render step: DATABASE_URL is required')
const db = createDb(url, { max: 2 })

type Request = {
  id: number
  op: 'email' | 'whatsapp' | 'switchable' | 'returnsLink' | 'emailExtras' | 'appJob' | 'composeReport' | 'automationStep' | 'automationAlert' | 'marketingMessage' | 'automationSteps' | 'automationFacts' | 'marketingEmail' | 'marketingWhatsapp'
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
    const { createRequire } = await import('node:module')
    const require = createRequire(new URL('../../../packages/queue/package.json', import.meta.url))
    const IORedis = require('ioredis') as typeof import('ioredis').default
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

async function composeReportOp(req: Request) {
  const { composeReport } = await import('../../../packages/core/src/member-account/report-compose.ts')
  return { ok: true, report: composeReport(req.period as never, req.figures as never, req.adminUrl ?? '') }
}

async function answer(req: Request): Promise<Record<string, unknown>> {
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
