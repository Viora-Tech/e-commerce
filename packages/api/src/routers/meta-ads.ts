import { loadEnv } from '@commerce/config'
import {
  type ChannelSyncQueue,
  disconnectMetaAds,
  loadAdsPageState,
  loadAdsReport,
  loadCampaignDetail,
  type MetaAdsDeps,
  metaAdsApp,
  metaAdsAuthorizeUrl,
  metaAdsReadOn,
  metaAdsReviewAsked,
  permissions,
  pickMetaAdAccount,
  type StoreContext,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'

/** Ads results' Meta access, as the admin builds it (the worker builds the same). */
export function metaAdsDeps(): MetaAdsDeps {
  const env = loadEnv(process.env)
  return {
    fetch,
    secret: env.SETTINGS_SECRET,
    adminUrl: env.ADMIN_URL,
    app: metaAdsApp(process.env),
  }
}

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** A range of the shop's days, at most a year and a bit (Meta keeps 37 months; we keep less). */
const Range = z
  .object({ from: Day, to: Day })
  .refine((r) => r.from <= r.to, 'The range ends before it starts.')
  .refine(
    (r) => new Date(r.to).getTime() - new Date(r.from).getTime() <= 400 * 86_400_000,
    'Pick at most a year.',
  )

type Ctx = { tx: StoreContext['tx']; scope: { storeId: string } }
const ctxOf = (context: Ctx): StoreContext => ({ tx: context.tx, storeId: context.scope.storeId })

/**
 * Sales channels › Facebook › Ads results: read-only. Nothing here calls Meta except the
 * sign-in address; numbers come from the copy the worker's insights sync keeps.
 */
export const metaAdsRouter = {
  /** Which screen the page shows: waiting for Meta, connect, pick an account, or ready. */
  state: can(permissions.ANALYTICS_READ).handler(({ context }) =>
    loadAdsPageState(ctxOf(context), {
      readOn: metaAdsReadOn(process.env),
      askedOn: metaAdsReviewAsked(process.env),
    }),
  ),
  /** The overview and the campaign list for a range of the shop's days. */
  report: can(permissions.ANALYTICS_READ)
    .input(Range)
    .handler(({ context, input }) => loadAdsReport(ctxOf(context), input)),
  campaign: can(permissions.ANALYTICS_READ)
    .input(z.object({ campaignId: z.string().min(1).max(40), range: Range }))
    .handler(async ({ context, input }) => {
      const detail = await loadCampaignDetail(ctxOf(context), input.campaignId, input.range)
      if (!detail) throw new ORPCError('NOT_FOUND', { message: 'No such campaign.' })
      return detail
    }),
  /** "Allow in Facebook": where to sign in to give `ads_read`. */
  connect: can(permissions.ONLINE_STORE_WRITE).handler(({ context }) => {
    if (!metaAdsReadOn(process.env))
      throw new ORPCError('PRECONDITION_FAILED', { message: 'Meta has not allowed this yet.' })
    return { url: metaAdsAuthorizeUrl(context.scope.storeId, metaAdsDeps()) }
  }),
  /** Step 3: the ad account that runs the shop's ads; its first sync starts straight away. */
  pickAccount: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ adAccountId: z.string().min(1).max(40) }))
    .handler(async ({ context, input }) => {
      await pickMetaAdAccount(ctxOf(context), input.adAccountId)
      await queueMetaAdsSync(context.channelSync, context.scope.storeId)
      return { ok: true }
    }),
  /** "Sync now": the ad account's last week (or first 90 days) again within a minute. */
  syncNow: can(permissions.ANALYTICS_READ).handler(async ({ context }) => {
    await queueMetaAdsSync(context.channelSync, context.scope.storeId)
    return { queued: Boolean(context.channelSync) }
  }),
  disconnect: can(permissions.ONLINE_STORE_WRITE).handler(async ({ context }) => {
    await disconnectMetaAds(ctxOf(context))
    return { ok: true }
  }),
}

/** Queues one store's insights sync on the sales channel queue, if the host has one. */
export async function queueMetaAdsSync(
  queue: ChannelSyncQueue | undefined,
  storeId: string,
): Promise<void> {
  if (!queue) return
  await queue.add(
    'meta-ads',
    { storeId, metaAds: true },
    // Three ':' parts at most (BullMQ): the time joins the third.
    { jobId: `meta-ads:${storeId}:now-${Date.now()}`, removeOnComplete: true },
  )
}
