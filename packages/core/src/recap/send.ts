/** SOURCE OF TRUTH: Year recap sending — WHAT: queues the recap messages the merchant confirmed (one per customer and channel), sends them in batches from the send date with each customer's code and private link, and sends the staff test / WHY: nothing goes out without a confirmed count; consent is checked again right before each message; a retry never messages anyone twice */
import { formatInZone } from '@commerce/dates'
import { marketingMessage, type StoreTx, yearRecapSend } from '@commerce/db'
import { renderEmail, type TemplateData } from '@commerce/notifications'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { isSuppressed } from '../email-suppression/guard'
import type { AudienceKind } from '../marketing/audience'
import { applyMergeTags } from '../marketing/email'
import {
  type MarketingDeps,
  marketingChannels,
  sendMarketingEmail,
  sendMarketingWhatsapp,
  storeSender,
} from '../marketing/send'
import { storeEmailBrand } from '../notifications/email-brand'
import { recapAudience } from './audience'
import { issueRecapCode } from './codes'
import { recapFacts, yearWindow } from './data'
import { linkExpiry, RECAP_PREVIEW_TTL_MS, recapUrl, signRecapToken } from './link'
import { sampleRecapFacts } from './sample'
import type { YearRecapSettings } from './schemas'
import { yearRecapState } from './settings'
import { buildRecapStory, type RecapStory } from './story'

/** Recipients one batch sends before handing back to the queue. */
const RECAP_BATCH_SIZE = 50
/** Messages go out from 10 am store time on the send day. */
const SEND_HOUR = 10

export type RecapSendProblem = 'off' | 'no-date' | 'no-channel' | 'link-ended'

export class RecapNotReady extends Error {
  constructor(readonly problems: RecapSendProblem[]) {
    super(`The recap cannot be sent yet: ${problems.join(', ')}`)
  }
}

/** The merchant saw one number and the audience is now another: confirm again. */
export class RecapCountChanged extends Error {
  constructor(readonly count: number) {
    super(`The number of customers changed to ${count}. Check it and confirm again.`)
  }
}

/** What stops Send: the page off, no send date, no channel, or links already ended. */
export function recapSendProblems(
  settings: YearRecapSettings,
  now: Date = new Date(),
  timeZone?: string,
): RecapSendProblem[] {
  const out: RecapSendProblem[] = []
  if (!settings.enabled) out.push('off')
  if (!settings.sendOn) out.push('no-date')
  if (!settings.email && !settings.whatsapp) out.push('no-channel')
  if (linkExpiry(settings.linkEndsOn, timeZone) <= now) out.push('link-ended')
  return out
}

/** 10 am store time on the send day; now when that has passed. */
function recapSendAt(sendOn: string, timeZone: string, now: Date = new Date()): Date {
  const at = new Date(linkExpiry(sendOn, timeZone).getTime() - (24 - SEND_HOUR) * 3_600_000)
  return at > now ? at : now
}

const channelsOf = (s: YearRecapSettings): AudienceKind[] =>
  [s.email ? ('email' as const) : null, s.whatsapp ? ('whatsapp' as const) : null].filter(
    (k): k is AudienceKind => k !== null,
  )

/** Everyone the send would reach now, per channel, and how many different customers that is. */
export async function recapRecipients(
  ctx: StoreContext,
  settings: YearRecapSettings,
  secret: string,
) {
  const byChannel = []
  for (const kind of channelsOf(settings)) {
    byChannel.push({
      kind,
      members: await recapAudience(
        ctx,
        { year: settings.year, audience: settings.audience, kind },
        secret,
      ),
    })
  }
  const customers = new Set(byChannel.flatMap((c) => c.members.map((m) => m.customerId)))
  return { byChannel, customers: customers.size }
}

/**
 * The merchant pressed Send and confirmed `expected` customers: one queued row per customer and
 * channel, due from the send date. Throws when the settings are not ready or the count moved.
 */
export async function queueRecapSend(
  ctx: StoreContext,
  input: { settings: YearRecapSettings; expected: number; secret: string; now?: Date },
): Promise<{ customers: number; messages: number; sendAt: Date }> {
  const now = input.now ?? new Date()
  const { settings } = input
  const w = await yearWindow(ctx.tx, ctx.storeId, settings.year)
  const problems = recapSendProblems(settings, now, w.timeZone)
  if (problems.length || !settings.sendOn) throw new RecapNotReady(problems)
  const { byChannel, customers } = await recapRecipients(ctx, settings, input.secret)
  if (customers !== input.expected) throw new RecapCountChanged(customers)
  const sendAt = recapSendAt(settings.sendOn, w.timeZone, now)
  let messages = 0
  for (const { kind, members } of byChannel) {
    for (let i = 0; i < members.length; i += 500) {
      const rows = await ctx.tx
        .insert(yearRecapSend)
        .values(
          members.slice(i, i + 500).map((m) => ({
            storeId: ctx.storeId,
            year: settings.year,
            customerId: m.customerId,
            channel: kind,
            to: m.to,
            sendAt,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: yearRecapSend.id })
      messages += rows.length
    }
  }
  return { customers, messages, sendAt }
}

/** Stops what has not gone out yet; sent messages stay sent. */
export async function cancelRecapSend(ctx: StoreContext, year: number): Promise<number> {
  const rows = await ctx.tx
    .update(yearRecapSend)
    .set({ status: 'skipped', error: 'cancelled' })
    .where(and(eq(yearRecapSend.year, year), eq(yearRecapSend.status, 'queued')))
    .returning({ id: yearRecapSend.id })
  return rows.length
}

export type RecapSendStatus = {
  queued: number
  sent: number
  failed: number
  skipped: number
  /** When the next queued message goes out. */
  nextAt: string | null
}

export async function recapSendStatus(ctx: StoreContext, year: number): Promise<RecapSendStatus> {
  const [row] = await ctx.tx
    .select({
      queued: sql<number>`count(*) filter (where ${yearRecapSend.status} = 'queued')::int`,
      sent: sql<number>`count(*) filter (where ${yearRecapSend.status} = 'sent')::int`,
      failed: sql<number>`count(*) filter (where ${yearRecapSend.status} = 'failed')::int`,
      skipped: sql<number>`count(*) filter (where ${yearRecapSend.status} = 'skipped')::int`,
      nextAt: sql<
        string | null
      >`min(${yearRecapSend.sendAt}) filter (where ${yearRecapSend.status} = 'queued')`,
    })
    .from(yearRecapSend)
    .where(eq(yearRecapSend.year, year))
  return {
    queued: row?.queued ?? 0,
    sent: row?.sent ?? 0,
    failed: row?.failed ?? 0,
    skipped: row?.skipped ?? 0,
    nextAt: row?.nextAt ? new Date(row.nextAt).toISOString() : null,
  }
}

/** "31 Jan 2027" in the store's zone. */
function dayLabel(day: string, timeZone: string): string {
  return formatInZone(
    new Date(`${day}T12:00:00Z`),
    { day: 'numeric', month: 'short', year: 'numeric' },
    { timeZone },
  )
}

/** The email and WhatsApp words for one customer's recap. */
async function recapTemplateData(
  ctx: StoreContext,
  input: { story: RecapStory; url: string; settings: YearRecapSettings; timeZone: string },
): Promise<TemplateData> {
  const sender = await storeSender(ctx.tx, ctx.storeId)
  return {
    storeName: sender.storeName,
    brand: await storeEmailBrand(ctx.tx, ctx.storeId),
    customerName: input.story.firstName ?? 'there',
    totalLabel: '',
    lines: [],
    paymentMethodLabel: '',
    recap: {
      year: input.story.year,
      url: input.url,
      endsLabel: dayLabel(input.settings.linkEndsOn, input.timeZone),
      hasGift: input.story.gift !== null,
    },
  }
}

type DueRow = typeof yearRecapSend.$inferSelect

async function finish(
  tx: StoreTx,
  row: DueRow,
  patch: Partial<Pick<DueRow, 'status' | 'error' | 'messageId' | 'code' | 'sentAt'>>,
) {
  await tx.update(yearRecapSend).set(patch).where(eq(yearRecapSend.id, row.id))
}

/**
 * Sends the next due batch for one store. Rows are locked with SKIP LOCKED so two workers never
 * send the same message; a failure is recorded per row and does not stop the batch. The page
 * turned off since the send was queued skips what is left.
 */
export async function sendRecapBatch(
  tx: StoreTx,
  storeId: string,
  deps: MarketingDeps,
  opts: { limit?: number; now?: Date } = {},
): Promise<{ sent: number; failed: number; done: boolean }> {
  const now = opts.now ?? new Date()
  const limit = opts.limit ?? RECAP_BATCH_SIZE
  const rows = await tx
    .select()
    .from(yearRecapSend)
    .where(and(eq(yearRecapSend.status, 'queued'), lte(yearRecapSend.sendAt, now)))
    .orderBy(asc(yearRecapSend.sendAt), asc(yearRecapSend.id))
    .limit(limit)
    .for('update', { skipLocked: true })
  if (rows.length === 0) return { sent: 0, failed: 0, done: true }
  const ctx = { tx, storeId }
  const { installed, settings } = await yearRecapState(tx, storeId)
  if (!installed || !settings.enabled) {
    for (const r of rows) await finish(tx, r, { status: 'skipped', error: 'recap turned off' })
    return { sent: 0, failed: 0, done: true }
  }
  const channels = await marketingChannels(tx, storeId, deps)
  const sender = await storeSender(tx, storeId)
  let sent = 0
  let failed = 0
  for (const r of rows) {
    const channel = r.channel === 'email' ? channels.email : channels.whatsapp
    if (!channel) {
      await finish(tx, r, { status: 'failed', error: `no ${r.channel} channel is enabled` })
      failed += 1
      continue
    }
    const facts = await recapFacts(ctx, { customerId: r.customerId, year: r.year })
    const story = buildRecapStory(facts, settings)
    if (story.kind === 'none') {
      await finish(tx, r, { status: 'skipped', error: 'no orders in the year' })
      continue
    }
    const w = await yearWindow(tx, storeId, r.year)
    const code = story.gift
      ? await issueRecapCode(tx, storeId, {
          customerId: r.customerId,
          year: r.year,
          prefix: settings.codePrefix,
          gift: story.gift,
          endsAt: linkExpiry(settings.codeEndsOn, w.timeZone),
          title: `Year recap ${r.year}`,
          now,
        })
      : null
    const [msg] = await tx
      .insert(marketingMessage)
      .values({ storeId, customerId: r.customerId, channel: r.channel, to: r.to })
      .returning({ id: marketingMessage.id })
    if (!msg) continue
    const token = signRecapToken(
      {
        purpose: 'recap',
        storeId,
        customerId: r.customerId,
        year: r.year,
        expiresAt: linkExpiry(settings.linkEndsOn, w.timeZone),
      },
      deps.settingsSecret,
    )
    const url = recapUrl(deps.storefrontUrl, token)
    const data = await recapTemplateData(ctx, { story, url, settings, timeZone: w.timeZone })
    const result =
      r.channel === 'email'
        ? await (async () => {
            const body = await renderEmail('year_recap', data)
            return sendMarketingEmail(tx, storeId, deps, channel, sender, {
              messageId: msg.id,
              to: r.to,
              customerId: r.customerId,
              subject: body.subject,
              previewText: `Your top gear, your go-to brand and a thank-you gift.`,
              blocks: [],
              designHtml: body.html,
              merge: { first_name: data.customerName, store_name: sender.storeName },
              utmCampaign: `year-recap-${r.year}`,
            })
          })()
        : await sendMarketingWhatsapp(
            tx,
            channel,
            {
              messageId: msg.id,
              to: r.to,
              customerId: r.customerId,
              template: {
                name: settings.whatsappTemplate,
                language: settings.whatsappLanguage,
                variables: [data.customerName, sender.storeName, url, data.recap?.endsLabel ?? ''],
              },
              merge: {},
            },
            applyMergeTags,
          )
    const skipped = !result.ok && (isSuppressed(result) || result.error === 'no_consent')
    await finish(tx, r, {
      status: result.ok ? 'sent' : skipped ? 'skipped' : 'failed',
      error: result.ok ? null : result.error.slice(0, 500),
      messageId: msg.id,
      code,
      sentAt: result.ok ? now : null,
    })
    if (result.ok) sent += 1
    else if (!skipped) failed += 1
  }
  const [left] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(yearRecapSend)
    .where(and(eq(yearRecapSend.status, 'queued'), lte(yearRecapSend.sendAt, now)))
  return { sent, failed, done: (left?.n ?? 0) === 0 }
}

/**
 * "Send me a test": the recap email of `customerId` (or the built-in sample) to the signed-in
 * staff member's own address only, marked as a test, with a preview link. No code is made.
 */
export async function sendRecapTest(
  ctx: StoreContext,
  deps: MarketingDeps,
  input: {
    to: string
    settings: YearRecapSettings
    customerId: string | null
    testPrefix: string
    now?: Date
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = input.now ?? new Date()
  const { settings } = input
  const channels = await marketingChannels(ctx.tx, ctx.storeId, deps)
  if (!channels.email?.sendMarketing) return { ok: false, error: 'no email channel is enabled' }
  const w = await yearWindow(ctx.tx, ctx.storeId, settings.year)
  const facts = input.customerId
    ? await recapFacts(ctx, { customerId: input.customerId, year: settings.year })
    : sampleRecapFacts('full', settings.year)
  const story = buildRecapStory(facts, settings)
  const token = signRecapToken(
    {
      purpose: 'recap-preview',
      storeId: ctx.storeId,
      customerId: input.customerId ?? 'sample-full',
      year: settings.year,
      expiresAt: new Date(now.getTime() + RECAP_PREVIEW_TTL_MS * 12),
    },
    deps.settingsSecret,
  )
  const data = await recapTemplateData(ctx, {
    story,
    url: recapUrl(deps.storefrontUrl, token),
    settings,
    timeZone: w.timeZone,
  })
  const body = await renderEmail('year_recap', data)
  const r = await channels.email.sendMarketing.call(channels.email, {
    kind: 'email',
    to: { email: input.to },
    subject: `${input.testPrefix} ${body.subject}`.trim(),
    html: body.html,
    text: body.text,
  })
  return r.ok ? { ok: true } : { ok: false, error: r.error }
}
