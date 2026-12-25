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
 *   { id, op: 'marketingRuns', storeId }            -> { id, ok, processed } (`processDueRuns`: the old
 *     automations' due runs of one store walked and their messages sent, as the marketing tick does)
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
  op: 'email' | 'whatsapp' | 'switchable' | 'returnsLink' | 'emailExtras' | 'appJob' | 'composeReport' | 'automationStep' | 'automationAlert' | 'marketingRuns'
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

/**
 * `processDueRuns` for one store with the deps `createMarketingWorker` builds (the store's channels,
 * its storefront origin). The parity harness only (WRS_FAKE_CHANNELS=1, loopback fakes): the
 * built-in SES and WhatsApp channels sending to the fake server, as tools/parity/ts-run.ts makes them.
 */
async function marketingRuns(req: Request) {
  if (!req.storeId) throw new Error('storeId is required')
  const storeId = req.storeId
  const { processDueRuns } = await import('../../../packages/core/src/marketing/automations.ts')
  const { storefrontOriginFor } = await import('../../../packages/core/src/domains/origin.ts')
  const { registriesForStore } = await import('../../../packages/core/src/plugins/registries.ts')
  const settingsSecret = process.env.SETTINGS_SECRET ?? ''
  const fallback = process.env.STOREFRONT_URL ?? ''
  const fake = process.env.WRS_FAKE_CHANNELS === '1' ? await fakeChannels() : null
  const r = await withStore(db, storeId as never, async (tx) =>
    processDueRuns(tx as never, storeId, {
      registry: fake ?? (await registriesForStore(tx as never, storeId)).notifications,
      settingsSecret,
      storefrontUrl: await storefrontOriginFor(tx as never, storeId, fallback),
    }),
  )
  return { ok: true, processed: r.processed }
}

/** The parity harness's channels: SES and WhatsApp on the loopback fake server, never AWS or Meta. */
async function fakeChannels() {
  const endpoint = process.env.SES_ENDPOINT
  const fake = process.env.FAKE_HTTP_BASE
  if (!endpoint?.startsWith('http://127.0.0.1:') || !fake?.startsWith('http://127.0.0.1:')) throw new Error('fake servers only')
  const { builtInNotificationRegistry } = await import('../../../packages/core/src/notifications/settings.ts')
  const { sesFactory, SesChannel } = await import('../../../packages/notifications-ses/src/ses.ts')
  const { makeSesClient } = await import('../../../packages/notifications-ses/src/client.ts')
  const { whatsappFactory, WhatsappChannel, GRAPH_API } = await import('../../../packages/notifications-whatsapp/src/whatsapp.ts')
  const ses = {
    ...sesFactory,
    create: (c: Parameters<typeof sesFactory.create>[0]) => new SesChannel(c, makeSesClient({ ...c, endpoint, maxAttempts: 1 })),
  }
  const whatsapp = {
    ...whatsappFactory,
    create: (c: Parameters<typeof whatsappFactory.create>[0]) =>
      new WhatsappChannel(c, (url, init) => {
        if (!url.startsWith(GRAPH_API)) throw new Error(`unexpected Graph address ${url}`)
        return fetch(`${fake}/graph/v26.0${url.slice(GRAPH_API.length)}`, init)
      }),
  }
  return builtInNotificationRegistry()
    .register(ses as never)
    .register(whatsapp as never)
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
  if (req.op === 'marketingRuns') return marketingRuns(req)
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
