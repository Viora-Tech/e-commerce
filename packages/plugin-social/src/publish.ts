/** SOURCE OF TRUTH: the `publish` job — WHAT: one post to one account: last-moment product check, Instagram's daily limit, the JPEG copies, the network call, and what each Meta answer does to the target / WHY: per-target work, so one network failing never blocks another and a retry never posts twice */
import type { StoreTx } from '@commerce/db'
import type { AppHookContext } from '@commerce/plugins'
import { and, eq, gt, inArray, lt } from 'drizzle-orm'
import { markNeedsReconnect, rollUpPosts, socialAccountToken } from './accounts'
import { connectorFor, networkBlocker, sendableMedia } from './connectors'
import { type SocialMessageCode, socialMessage } from './copy'
import { classifyMetaError } from './errors'
import { graphClient, type SocialMetaApp, socialMetaApp } from './graph'
import { preparePostImages } from './image'
import { composeCaption, dailyLimitDecision, shouldAskMetaQuota, slowDownUntil } from './limits'
import {
  ContainerGoneError,
  instagramQuotaUsage,
  type PublishResult,
  publishFacebook,
  publishInstagram,
} from './networks'
import {
  type SocialAccountRow,
  type SocialPostRow,
  type SocialPostTargetRow,
  socialAccount,
  socialPost,
  socialPostTarget,
} from './schema'
import { loadPostableProduct } from './stock'
import { unpostableReason } from './stock-rules'

export type PublishDeps = {
  fetch: typeof fetch
  app: SocialMetaApp | null
  now: () => Date
  sleep?: ((ms: number) => Promise<void>) | undefined
}

const defaultDeps = (): PublishDeps => ({
  fetch,
  app: socialMetaApp(process.env),
  now: () => new Date(),
})

/** A not-ready Instagram container is checked again after this long. */
const NOT_READY_MS = 60_000
/** After this many not-ready rounds the container is given up and a new one made. */
const MAX_NOT_READY = 10

export type PublishJobData = { targetId: string }

const targetIdOf = (data: unknown): string | null => {
  const id = (data as Partial<PublishJobData> | null)?.targetId
  return typeof id === 'string' && id ? id : null
}

type Loaded = { target: SocialPostTargetRow; post: SocialPostRow; account: SocialAccountRow | null }

async function load(tx: StoreTx, targetId: string): Promise<Loaded | null> {
  const [target] = await tx.select().from(socialPostTarget).where(eq(socialPostTarget.id, targetId))
  if (!target) return null
  const [post] = await tx.select().from(socialPost).where(eq(socialPost.id, target.postId))
  if (!post) return null
  const [account] = target.accountId
    ? await tx.select().from(socialAccount).where(eq(socialAccount.id, target.accountId))
    : []
  return { target, post, account: account ?? null }
}

type Settle = Partial<
  Pick<
    SocialPostTargetRow,
    | 'status'
    | 'dueAt'
    | 'containerId'
    | 'remoteId'
    | 'permalink'
    | 'attempts'
    | 'errorCode'
    | 'errorMessage'
    | 'publishedAt'
  >
>

async function settle(tx: StoreTx, target: SocialPostTargetRow, patch: Settle, now: Date) {
  await tx
    .update(socialPostTarget)
    .set({ ...patch, updatedAt: now })
    .where(eq(socialPostTarget.id, target.id))
  await rollUpPosts(tx, [target.postId])
}

const said = (code: SocialMessageCode) => ({ errorCode: code, errorMessage: socialMessage(code) })

/**
 * Decided before any call to Meta: why this target must not go out now (`stop`), or whether
 * Instagram's own count must be asked first (`askQuota`, close to 100 of ours in 24 hours).
 */
async function preflight(
  tx: StoreTx,
  { post, account }: Loaded,
  now: Date,
): Promise<{ stop: Settle | null; askQuota: boolean }> {
  const go = { stop: null, askQuota: false }
  if (!account) return { ...go, stop: { status: 'cancelled', ...said('account_removed') } }
  // Lost access: held (no due time) until it is connected again, or failed after 7 days.
  if (account.status !== 'connected') {
    return { ...go, stop: { status: 'scheduled', dueAt: null, ...said('token_invalid') } }
  }
  if (post.status === 'cancelled') return { ...go, stop: { status: 'cancelled' } }
  if (post.productId || post.source !== 'manual') {
    const p = post.productId ? await loadPostableProduct(tx, post.productId) : null
    const reason = unpostableReason(p)
    if (reason) return { ...go, stop: { status: 'skipped', ...said(reason) } }
  }
  // The YouTube connector is not built yet; YouTube takes only posts with a video.
  const blocked = networkBlocker(account.network, post.media)
  if (blocked) return { ...go, stop: { status: 'skipped', ...said(blocked) } }
  if (account.network !== 'instagram') return go
  const times = await publishedTimes(tx, account.id, now)
  if (shouldAskMetaQuota(times.length)) return { ...go, askQuota: true }
  const decision = dailyLimitDecision(times, now)
  return decision.ok
    ? go
    : {
        ...go,
        stop: { status: 'scheduled', dueAt: decision.retryAt, ...said('daily_limit_moved') },
      }
}

/** Push this account's other due posts back while Meta reports heavy use. */
async function slowAccount(tx: StoreTx, accountId: string, until: Date) {
  await tx
    .update(socialPostTarget)
    .set({ dueAt: until, ...said('rate_limit_moved'), updatedAt: new Date() })
    .where(
      and(
        eq(socialPostTarget.accountId, accountId),
        eq(socialPostTarget.status, 'scheduled'),
        lt(socialPostTarget.dueAt, until),
      ),
    )
}

/**
 * The `publish` job. Only a target the due sweep claimed (`publishing`) is worked on, so a
 * second delivery of the job is a no-op once it settled. Final refusals settle the target and
 * return; only errors worth another try throw, for the queue's retries (`jobFailed` then marks
 * it failed after the last one).
 */
export async function publishTarget(
  ctx: AppHookContext,
  data: unknown,
  deps: PublishDeps = defaultDeps(),
): Promise<void> {
  const targetId = targetIdOf(data)
  if (!targetId) return
  const now = deps.now()
  const loaded = await ctx.inStore((tx) => load(tx, targetId))
  if (loaded?.target.status !== 'publishing') return
  const { target, post, account } = loaded

  const { stop, askQuota } = await ctx.inStore((tx) => preflight(tx, loaded, now))
  if (stop) {
    await ctx.inStore((tx) => settle(tx, target, stop, now))
    return
  }
  if (!account) return
  if (account.network === 'x') {
    // No X API (owner, 29 Nov 2026): the merchant posts it from the filled "Post to X" link.
    await ctx.inStore((tx) =>
      settle(tx, target, { status: 'ready_manual', errorCode: null, errorMessage: null }, now),
    )
    ctx.reportActivity?.('A post is ready to post on X')
    return
  }
  if (!deps.app) {
    await ctx.inStore((tx) =>
      settle(tx, target, { status: 'failed', ...said('not_configured') }, now),
    )
    return
  }
  const graph = graphClient(deps.fetch, deps.app)
  const token = socialAccountToken(account, ctx.settingsSecret)

  if (askQuota) {
    // Close to 100 of our own in 24 hours: Meta's count decides (posts made in the app count too).
    const usage = await instagramQuotaUsage(graph, account.externalId, token)
    const times = await ctx.inStore((tx) => publishedTimes(tx, account.id, now))
    const decision = dailyLimitDecision(times, now, usage)
    if (!decision.ok) {
      await ctx.inStore((tx) =>
        settle(
          tx,
          target,
          { status: 'scheduled', dueAt: decision.retryAt, ...said('daily_limit_moved') },
          now,
        ),
      )
      return
    }
  }

  const images = await preparePostImages(ctx, post.id)
  const imageUrls = sendableMedia(account.network, images ?? []).flatMap((m) =>
    m.jpegUrl ? [m.jpegUrl] : [],
  )
  const caption = composeCaption({
    network: account.network,
    caption: target.captionOverride ?? post.caption,
    hashtags: post.hashtags,
    linkUrl: post.linkUrl,
  })
  const input = { externalId: account.externalId, token, imageUrls, caption }
  const attempts = target.attempts + 1

  let result: PublishResult
  try {
    result =
      account.network === 'instagram'
        ? await publishInstagram(
            {
              graph,
              sleep: deps.sleep,
              onContainer: (containerId) =>
                ctx.inStore(async (tx) => {
                  await tx
                    .update(socialPostTarget)
                    .set({ containerId, updatedAt: deps.now() })
                    .where(eq(socialPostTarget.id, target.id))
                }),
            },
            input,
            target.containerId,
          )
        : await publishFacebook(graph, input)
  } catch (err) {
    await ctx.inStore((tx) => onError(tx, ctx.storeId, target, account, err, attempts, now))
    return
  }

  await ctx.inStore(async (tx) => {
    if (result.state === 'not_ready') {
      const giveUp = attempts >= MAX_NOT_READY
      await settle(
        tx,
        target,
        {
          status: 'scheduled',
          dueAt: new Date(now.getTime() + NOT_READY_MS),
          containerId: giveUp ? null : result.containerId,
          attempts,
          ...said('not_ready_moved'),
        },
        now,
      )
    } else {
      await settle(
        tx,
        target,
        {
          status: 'published',
          remoteId: result.remoteId,
          permalink: result.permalink,
          publishedAt: deps.now(),
          attempts,
          errorCode: null,
          errorMessage: null,
        },
        now,
      )
    }
    const until = slowDownUntil(result.usage, now)
    if (until) await slowAccount(tx, account.id, until)
  })
  if (result.state === 'published') {
    ctx.reportActivity?.(`Posted to ${connectorFor(account.network).label}`)
  }
}

async function publishedTimes(tx: StoreTx, accountId: string, now: Date): Promise<Date[]> {
  const rows = await tx
    .select({ at: socialPostTarget.publishedAt })
    .from(socialPostTarget)
    .where(
      and(
        eq(socialPostTarget.accountId, accountId),
        eq(socialPostTarget.status, 'published'),
        gt(socialPostTarget.publishedAt, new Date(now.getTime() - 24 * 60 * 60_000)),
      ),
    )
  return rows.flatMap((r) => (r.at ? [r.at] : []))
}

/** What a failed call does: retry (throw), slow down, hold for reconnecting, or fail for good. */
async function onError(
  tx: StoreTx,
  storeId: string,
  target: SocialPostTargetRow,
  account: SocialAccountRow,
  err: unknown,
  attempts: number,
  now: Date,
): Promise<void> {
  if (err instanceof ContainerGoneError) {
    // A fresh container on the next try; the target stays claimed for the queue's retry.
    await tx
      .update(socialPostTarget)
      .set({ containerId: null, attempts, updatedAt: now })
      .where(eq(socialPostTarget.id, target.id))
    throw err
  }
  const verdict = classifyMetaError(err)
  if (verdict.kind === 'retry') {
    await tx
      .update(socialPostTarget)
      .set({ attempts, ...said(verdict.code), updatedAt: now })
      .where(eq(socialPostTarget.id, target.id))
    throw err
  }
  if (verdict.kind === 'slow_down') {
    const until = slowDownUntil(100, now) as Date
    await settle(
      tx,
      target,
      { status: 'scheduled', dueAt: until, attempts, ...said(verdict.code) },
      now,
    )
    await slowAccount(tx, account.id, until)
    return
  }
  if (verdict.kind === 'reconnect') {
    await markNeedsReconnect(tx, storeId, account.id, verdict.code)
    await settle(
      tx,
      target,
      { status: 'scheduled', dueAt: null, attempts, ...said(verdict.code) },
      now,
    )
    return
  }
  const detail = err instanceof Error ? err.message : ''
  await settle(
    tx,
    target,
    {
      status: 'failed',
      attempts,
      errorCode: verdict.code,
      errorMessage: detail
        ? `${socialMessage(verdict.code)}: ${detail}`.slice(0, 500)
        : socialMessage(verdict.code),
    },
    now,
  )
}

/** `jobFailed.publish`: every retry threw. A target still claimed ends `failed`, in plain words. */
export async function markTargetFailed(ctx: AppHookContext, data: unknown): Promise<void> {
  const targetId = targetIdOf(data)
  if (!targetId) return
  await ctx.inStore(async (tx) => {
    const rows = await tx
      .update(socialPostTarget)
      .set({ status: 'failed', ...said('gave_up'), updatedAt: new Date() })
      .where(
        and(eq(socialPostTarget.id, targetId), inArray(socialPostTarget.status, ['publishing'])),
      )
      .returning({ postId: socialPostTarget.postId })
    await rollUpPosts(
      tx,
      rows.map((r) => r.postId),
    )
  })
}
