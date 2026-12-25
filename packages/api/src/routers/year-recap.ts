/**
 * The Year recap app (`yearRecap.*`): its settings, the counts for each group and channel, a
 * preview of one customer (or a sample), the staff test email, and Send. Send always needs the
 * count the merchant confirmed: a different count now answers CONFLICT so they confirm again.
 * The test goes only to the signed-in staff member's own email. The app must be installed.
 */
import { loadEnv } from '@commerce/config'
import {
  buildRecapStory,
  cancelRecapSend,
  clearRecapCache,
  permissions,
  queueRecapSend,
  RECAP_PREVIEW_TTL_MS,
  RecapCountChanged,
  RecapNotReady,
  recapCounts,
  recapFacts,
  recapRecipients,
  recapSendProblems,
  recapSendStatus,
  recapTopCustomers,
  recapUrl,
  sampleRecapCustomer,
  sampleRecapFacts,
  saveYearRecapSettings,
  sendRecapTest,
  signRecapToken,
  storefrontOriginFor,
  YearRecapSettingsSchema,
  yearRecapState,
  yearWindow,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { marketingDeps } from '../services/marketing-campaigns.service'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

const env = () => {
  const e = loadEnv(process.env)
  return { settingsSecret: e.SETTINGS_SECRET, storefrontUrl: e.STOREFRONT_URL }
}

/** The store's app state; PRECONDITION_FAILED when it has not installed the app. */
async function requireApp(context: Ctx) {
  const state = await yearRecapState(context.tx, context.scope.storeId)
  if (!state.installed) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Year recap app first' })
  }
  return state
}

const ctxOf = (context: Ctx) => ({ storeId: context.scope.storeId, tx: context.tx })

/** Who to preview: a chosen customer, else a fitting customer of the store, else the sample. */
const previewInput = z.object({
  customerId: z.uuid().nullable().default(null),
  kind: z.enum(['full', 'one']).default('full'),
})

export const yearRecapRouter = {
  /** Settings, what stops Send, the counts per group and channel, and the send so far. */
  state: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    const { settings } = await requireApp(context)
    const ctx = ctxOf(context)
    const w = await yearWindow(ctx.tx, ctx.storeId, settings.year)
    const counts = await recapCounts(
      ctx,
      { year: settings.year, audience: settings.audience },
      env().settingsSecret,
    )
    return {
      settings,
      counts,
      problems: recapSendProblems(settings, new Date(), w.timeZone),
      status: await recapSendStatus(ctx, settings.year),
    }
  }),

  saveSettings: can(permissions.MARKETING_WRITE)
    .input(YearRecapSettingsSchema)
    .handler(async ({ context, input }) => {
      await requireApp(context)
      const saved = await saveYearRecapSettings(context.tx, context.scope.storeId, input)
      clearRecapCache(context.scope.storeId)
      return saved
    }),

  /** Up to 30 customers with orders in the year, most orders first, for the preview picker. */
  sampleCustomers: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    const { settings } = await requireApp(context)
    return recapTopCustomers(ctxOf(context), { year: settings.year, limit: 30 })
  }),

  /** One customer's story (or a sample's) and a two-hour preview link to the real page. */
  preview: can(permissions.MARKETING_READ)
    .input(previewInput)
    .handler(async ({ context, input }) => {
      const { settings } = await requireApp(context)
      const ctx = ctxOf(context)
      const customerId =
        input.customerId ??
        (await sampleRecapCustomer(ctx, { year: settings.year, kind: input.kind }))
      const facts = customerId
        ? await recapFacts(ctx, { customerId, year: settings.year })
        : sampleRecapFacts(input.kind, settings.year)
      const e = env()
      const token = signRecapToken(
        {
          purpose: 'recap-preview',
          storeId: ctx.storeId,
          customerId: customerId ?? `sample-${input.kind}`,
          year: settings.year,
          expiresAt: new Date(Date.now() + RECAP_PREVIEW_TTL_MS),
        },
        e.settingsSecret,
      )
      const origin = await storefrontOriginFor(ctx.tx, ctx.storeId, e.storefrontUrl)
      return {
        sample: customerId === null,
        story: buildRecapStory(facts, settings),
        url: recapUrl(origin, token),
      }
    }),

  /** "Send me a test": to the signed-in staff member's own email only, never anyone else. */
  sendTest: can(permissions.MARKETING_SEND)
    .input(z.object({ customerId: z.uuid().nullable().default(null) }))
    .handler(async ({ context, input }) => {
      const { settings } = await requireApp(context)
      const to = context.session.user.email
      if (!to) throw new ORPCError('BAD_REQUEST', { message: 'Your account has no email' })
      const r = await sendRecapTest(
        ctxOf(context),
        await marketingDeps(context.tx, context.scope.storeId, env()),
        { to, settings, customerId: input.customerId, testPrefix: '[Test]' },
      )
      if (!r.ok) throw new ORPCError('BAD_REQUEST', { message: r.error })
      return { to }
    }),

  /** How many customers Send would reach right now (the confirm dialog's number). */
  sendCount: can(permissions.MARKETING_SEND).handler(async ({ context }) => {
    const { settings } = await requireApp(context)
    const r = await recapRecipients(ctxOf(context), settings, env().settingsSecret)
    return {
      customers: r.customers,
      byChannel: r.byChannel.map((c) => ({ kind: c.kind, count: c.members.length })),
    }
  }),

  /** Queues the confirmed send; `expected` is the count the merchant saw and confirmed. */
  send: can(permissions.MARKETING_SEND)
    .input(z.object({ expected: z.number().int().min(1) }))
    .handler(async ({ context, input }) => {
      const { settings } = await requireApp(context)
      try {
        const r = await queueRecapSend(ctxOf(context), {
          settings,
          expected: input.expected,
          secret: env().settingsSecret,
        })
        return { ...r, sendAt: r.sendAt.toISOString() }
      } catch (err) {
        if (err instanceof RecapCountChanged) {
          throw new ORPCError('CONFLICT', { message: err.message, data: { count: err.count } })
        }
        if (err instanceof RecapNotReady) {
          throw new ORPCError('PRECONDITION_FAILED', {
            message: err.message,
            data: { problems: err.problems },
          })
        }
        throw err
      }
    }),

  /** Stops the messages that have not gone out yet. */
  cancel: can(permissions.MARKETING_SEND).handler(async ({ context }) => {
    const { settings } = await requireApp(context)
    return { cancelled: await cancelRecapSend(ctxOf(context), settings.year) }
  }),
}
