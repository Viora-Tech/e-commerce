import { permissions } from '@commerce/core'
import { TARGET_METRICS } from '@commerce/core/home-metrics'
import { z } from 'zod'
import { can } from '../procedures'
import {
  createTarget,
  deleteTarget,
  listTargets,
  setTargetOnDashboard,
  suggestTargets,
  updateTarget,
} from '../services/analytics-targets.service'

/** A target's fields as the Create target page sends them; money in paise, rates in percent. */
const TargetInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  metric: z.enum(TARGET_METRICS),
  targetValue: z.number().positive().max(1e15),
  period: z.object({ start: z.iso.date(), end: z.iso.date() }),
  onDashboard: z.boolean().default(true),
})

/**
 * Analytics → dashboard targets (Shopify's "Try targets"): a goal for one metric over a month,
 * its progress read from the dashboard's own figures. Same permission as the dashboard and its
 * saved reports.
 */
export const analyticsTargetsRouter = {
  /** Every target with its current figure, progress, status and days left. */
  list: can(permissions.ANALYTICS_READ).handler(({ context }) =>
    listTargets(context.tx, { storeId: context.scope.storeId, visitors: context.visitors }),
  ),

  /** Suggested targets for this month from last month and the last three months. */
  suggestions: can(permissions.ANALYTICS_READ).handler(({ context }) =>
    suggestTargets(context.tx, { storeId: context.scope.storeId, visitors: context.visitors }),
  ),

  /** Saves a new target (Create target → Save to dashboard) and answers it with its progress. */
  create: can(permissions.ANALYTICS_READ)
    .input(TargetInputSchema)
    .handler(({ context, input }) =>
      createTarget(context.tx, input, context.session?.user?.id ?? null, {
        storeId: context.scope.storeId,
        visitors: context.visitors,
      }),
    ),

  /** Saves an edited target over the old one. */
  update: can(permissions.ANALYTICS_READ)
    .input(TargetInputSchema.extend({ id: z.uuid() }))
    .handler(({ context, input: { id, ...input } }) =>
      updateTarget(context.tx, id, input, {
        storeId: context.scope.storeId,
        visitors: context.visitors,
      }),
    ),

  /** "Remove from dashboard" (and back): the target stays, only its card goes. */
  setOnDashboard: can(permissions.ANALYTICS_READ)
    .input(z.object({ id: z.uuid(), onDashboard: z.boolean() }))
    .handler(({ context, input }) => setTargetOnDashboard(context.tx, input.id, input.onDashboard)),

  /** Deletes a target for good. */
  delete: can(permissions.ANALYTICS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => deleteTarget(context.tx, input.id)),
}
