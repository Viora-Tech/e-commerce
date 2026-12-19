import { QUERY_WRITER_REQUEST_MAX } from '@commerce/ai/client'
import { addressStepStops, checkoutFunnel, permissions } from '@commerce/core'
import { z } from 'zod'
import { can, canDetached } from '../procedures'
import { AnswerSnapshotSchema } from '../services/ai/answer-table'
import { refineQuery } from '../services/ai/query-writer'
import { analyticsLive, analyticsOverview, bigSaleDays } from '../services/analytics.service'
import { resolveRange } from '../services/analytics-buckets'
import { runCustomQuery } from '../services/analytics-query.service'
import { analyticsReport } from '../services/analytics-report.service'
import { REPORTS } from '../services/analytics-reports'
import {
  deleteSavedReport,
  getSavedReport,
  listSavedReports,
  renameSavedReport,
  saveReport,
  updateSavedQuery,
} from '../services/saved-reports.service'
import { analyticsTargetsRouter } from './analytics-targets'

const QUERY_MAX = 4000

const rangeInput = z.object({
  key: z.enum(['today', '7d', '30d', '90d', 'custom']).default('30d'),
  /** ISO dates, read only when `key` is `custom`. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** What the previous figures compare against; `none` leaves them out of reports. */
  compare: z.enum(['previous', 'year', 'none']).optional(),
})

export const analyticsRouter = {
  /** KPI tiles, sales over time, breakdown cards and the funnel for one range. */
  overview: can(permissions.ANALYTICS_READ)
    .input(z.object({ range: rangeInput.default({ key: '30d' }) }))
    .handler(({ context, input }) =>
      analyticsOverview(context.tx, {
        range: input.range,
        storeId: context.scope.storeId,
        visitors: context.visitors,
      }),
    ),

  /**
   * Checkout drop-off for one range (the Analytics card): checkouts opened in it, then how many
   * entered a contact, got shipping choices, started payment and paid (core `checkoutFunnel`),
   * and where shoppers who did not order stopped on the address step (`addressStepStops`).
   */
  checkoutDropOff: can(permissions.ANALYTICS_READ)
    .input(z.object({ range: rangeInput.default({ key: '30d' }) }))
    .handler(async ({ context, input }) => {
      const range = resolveRange(input.range, new Date())
      const ctx = { storeId: context.scope.storeId, tx: context.tx }
      const span = { from: range.from, to: range.to }
      return {
        funnel: await checkoutFunnel(ctx, span),
        addressStops: await addressStepStops(ctx, span),
      }
    }),

  /** Visitors now, carts in flight and the last hour of activity. */
  live: can(permissions.ANALYTICS_READ).handler(({ context }) =>
    analyticsLive(context.tx, {
      storeId: context.scope.storeId,
      visitors: context.visitors,
    }),
  ),

  /** The store's biggest sales days in the last year, for the date picker's "Big sale days". */
  bigSaleDays: can(permissions.ANALYTICS_READ).handler(({ context }) => bigSaleDays(context.tx)),

  /**
   * Answers questions about sales, units sold and refunds with a ShopifyQL-like query (WHERE, GROUP BY, DURING all_time…): parsed, then fixed SQL with bound values, read-only.
   * The analyticsQuery tool carries the whole language. Customer names show only to members
   * who may read customers.
   */
  query: can(permissions.ANALYTICS_READ)
    .input(z.object({ source: z.string().max(QUERY_MAX) }))
    .handler(({ context, input }) =>
      runCustomQuery(context.tx, input.source, {
        customerNames: context.scope.can(permissions.CUSTOMERS_READ) ? 'full' : 'hidden',
      }),
    ),

  /**
   * "Refine with AI" in the query editor: the request and the current query in, new query text
   * out, already parsed (never run here). Uses the assistant's switch and allowance.
   */
  refineQuery: canDetached(permissions.ANALYTICS_READ)
    .input(
      z.object({
        request: z.string().trim().min(1).max(QUERY_WRITER_REQUEST_MAX),
        current: z.string().max(QUERY_MAX).default(''),
      }),
    )
    .handler(({ context, input, signal }) => refineQuery(context, input, signal)),

  /** The report catalogue; static, so the page can render before any query runs. */
  reports: can(permissions.ANALYTICS_READ).handler(() => REPORTS),

  report: can(permissions.ANALYTICS_READ)
    .input(
      z.object({
        slug: z.string().trim().min(1).max(60),
        range: rangeInput.default({ key: '30d' }),
      }),
    )
    .handler(({ context, input }) =>
      analyticsReport(context.tx, input.slug, { range: input.range }),
    ),

  /** Reports saved under the merchant's own name: a catalogue report and its range. */
  savedReports: can(permissions.ANALYTICS_READ).handler(({ context }) =>
    listSavedReports(context.tx),
  ),

  saveReport: can(permissions.ANALYTICS_READ)
    .input(
      z.object({
        name: z.string().trim().min(1).max(120),
        reportSlug: z.string().trim().min(1).max(60),
        range: rangeInput,
        /** The query text, for a saved custom query (`reportSlug` 'query'). */
        query: z.string().max(QUERY_MAX).optional(),
        /** An AI answer's table kept as it was (`reportSlug` 'answer'). */
        snapshot: AnswerSnapshotSchema.optional(),
      }),
    )
    .handler(({ context, input }) =>
      saveReport(context.tx, context.scope.storeId, input, context.session?.user?.id ?? null),
    ),

  /** One saved report, to open a saved custom query in the editor. */
  getSavedReport: can(permissions.ANALYTICS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => getSavedReport(context.tx, input.id)),

  /** Saves a custom query's edited text over the saved one ("Save" on a saved query). */
  updateSavedQuery: can(permissions.ANALYTICS_READ)
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(120),
        query: z.string().max(QUERY_MAX),
        range: rangeInput,
      }),
    )
    .handler(({ context, input }) => updateSavedQuery(context.tx, input)),

  renameSavedReport: can(permissions.ANALYTICS_READ)
    .input(z.object({ id: z.uuid(), name: z.string().trim().min(1).max(120) }))
    .handler(({ context, input }) => renameSavedReport(context.tx, input.id, input.name)),

  deleteSavedReport: can(permissions.ANALYTICS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => deleteSavedReport(context.tx, input.id)),

  /** Dashboard targets ("Try targets"): goals for a metric over a month, with progress. */
  targets: analyticsTargetsRouter,
}
