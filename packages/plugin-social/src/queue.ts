/** SOURCE OF TRUTH: the Social posting queue — WHAT: posts for the queue, calendar and Home (with each account's result, the product and a thumbnail), retrying a failed account, cancelling a post, editing a post that has not started and the Home counts / WHY: the admin screens read and change posts through one checked path; a post that already went out is never edited */
import { media as mediaTable, product, type StoreTx } from '@commerce/db'
import { and, asc, desc, eq, gte, inArray, lt, ne, type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import { rollUpPosts } from './accounts'
import { CAPTION_LIMITS } from './limits'
import {
  SOCIAL_NETWORKS,
  type SocialPostStatus,
  socialAccount,
  socialPost,
  socialPostTarget,
} from './schema'
import { xIntentUrl } from './x-intent'

/** The queue's tabs; `all` is the calendar (a date range, nothing cancelled). */
export const SOCIAL_QUEUE_TABS = [
  'scheduled',
  'needs_approval',
  'published',
  'failed',
  'all',
] as const
export type SocialQueueTab = (typeof SOCIAL_QUEUE_TABS)[number]

export const ListSocialPostsSchema = z.object({
  tab: z.enum(SOCIAL_QUEUE_TABS).default('scheduled'),
  /** Calendar range (post time), inclusive start, exclusive end. */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.number().int().min(1).max(500).default(100),
})
export type ListSocialPostsInput = z.input<typeof ListSocialPostsSchema>

const TAB_STATUSES: Record<Exclude<SocialQueueTab, 'all'>, SocialPostStatus[]> = {
  scheduled: ['draft', 'scheduled', 'publishing'],
  needs_approval: ['needs_approval'],
  published: ['published', 'partly_failed'],
  failed: ['failed', 'partly_failed'],
}

/** Posts for one tab or date range, newest first for history and soonest first for what is ahead. */
export async function listSocialPosts(tx: StoreTx, raw: ListSocialPostsInput) {
  const input = ListSocialPostsSchema.parse(raw)
  const where: SQL[] = []
  if (input.tab === 'all') where.push(ne(socialPost.status, 'cancelled'))
  else where.push(inArray(socialPost.status, TAB_STATUSES[input.tab]))
  if (input.from) where.push(gte(socialPost.scheduledAt, input.from))
  if (input.to) where.push(lt(socialPost.scheduledAt, input.to))
  const ahead = input.tab === 'scheduled' || input.tab === 'needs_approval' || input.tab === 'all'
  const posts = await tx
    .select({
      id: socialPost.id,
      status: socialPost.status,
      source: socialPost.source,
      caption: socialPost.caption,
      hashtags: socialPost.hashtags,
      linkUrl: socialPost.linkUrl,
      media: socialPost.media,
      scheduledAt: socialPost.scheduledAt,
      createdAt: socialPost.createdAt,
      aiWritten: socialPost.aiWritten,
      productId: socialPost.productId,
      productTitle: product.title,
    })
    .from(socialPost)
    .leftJoin(product, eq(product.id, socialPost.productId))
    .where(and(...where))
    .orderBy(ahead ? asc(socialPost.scheduledAt) : desc(socialPost.scheduledAt))
    .limit(input.limit)
  if (!posts.length) return []
  const ids = posts.map((p) => p.id)
  const targets = await tx
    .select({
      id: socialPostTarget.id,
      postId: socialPostTarget.postId,
      accountId: socialPostTarget.accountId,
      network: socialAccount.network,
      accountName: socialAccount.name,
      username: socialAccount.username,
      status: socialPostTarget.status,
      captionOverride: socialPostTarget.captionOverride,
      dueAt: socialPostTarget.dueAt,
      errorCode: socialPostTarget.errorCode,
      errorMessage: socialPostTarget.errorMessage,
      permalink: socialPostTarget.permalink,
      publishedAt: socialPostTarget.publishedAt,
    })
    .from(socialPostTarget)
    .leftJoin(socialAccount, eq(socialAccount.id, socialPostTarget.accountId))
    .where(inArray(socialPostTarget.postId, ids))
  const firstMedia = posts.map((p) => p.media[0]?.mediaId).filter((m): m is string => !!m)
  const thumbs = firstMedia.length
    ? await tx
        .select({ id: mediaTable.id, url: mediaTable.url, contentType: mediaTable.contentType })
        .from(mediaTable)
        .where(inArray(mediaTable.id, firstMedia))
    : []
  const thumbOf = new Map(thumbs.map((t) => [t.id, t]))
  return posts.map((p) => {
    const first = p.media[0] ? thumbOf.get(p.media[0].mediaId) : undefined
    return {
      ...p,
      thumbUrl: first?.url ?? null,
      thumbIsVideo: first?.contentType?.startsWith('video/') ?? false,
      targets: targets
        .filter((t) => t.postId === p.id)
        .map((t) => ({
          ...t,
          // The filled "Post to X" link, for a copy waiting for the merchant to post it.
          xIntentUrl:
            t.status === 'ready_manual'
              ? xIntentUrl({
                  caption: t.captionOverride ?? p.caption,
                  hashtags: p.hashtags,
                  url: p.linkUrl,
                })
              : null,
        })),
    }
  })
}
export type SocialQueuePost = Awaited<ReturnType<typeof listSocialPosts>>[number]

export type QueueChangeResult = { ok: true } | { ok: false; code: 'not_found' | 'account_removed' }

/** Send a failed account's copy again now (the account must still be connected). */
export async function retrySocialTarget(
  tx: StoreTx,
  targetId: string,
  now = new Date(),
): Promise<QueueChangeResult> {
  const [target] = await tx
    .select({
      postId: socialPostTarget.postId,
      status: socialPostTarget.status,
      accountStatus: socialAccount.status,
    })
    .from(socialPostTarget)
    .leftJoin(socialAccount, eq(socialAccount.id, socialPostTarget.accountId))
    .where(eq(socialPostTarget.id, targetId))
  if (!target || target.status !== 'failed') return { ok: false, code: 'not_found' }
  if (target.accountStatus !== 'connected') return { ok: false, code: 'account_removed' }
  await tx
    .update(socialPostTarget)
    .set({
      status: 'scheduled',
      dueAt: now,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    })
    .where(eq(socialPostTarget.id, targetId))
  await rollUpPosts(tx, [target.postId])
  return { ok: true }
}

/** Cancel every account's copy that has not started; what already went out stays. */
export async function cancelSocialPost(tx: StoreTx, postId: string, now = new Date()) {
  const rows = await tx
    .update(socialPostTarget)
    .set({ status: 'cancelled', dueAt: null, updatedAt: now })
    .where(
      and(
        eq(socialPostTarget.postId, postId),
        inArray(socialPostTarget.status, ['scheduled', 'ready_manual']),
      ),
    )
    .returning({ id: socialPostTarget.id })
  if (!rows.length) return false
  await rollUpPosts(tx, [postId])
  return true
}

/** The merchant posted an X copy from its "Post to X" link: it counts as published now. */
export async function markSocialTargetPosted(tx: StoreTx, targetId: string, now = new Date()) {
  const [row] = await tx
    .update(socialPostTarget)
    .set({
      status: 'published',
      publishedAt: now,
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    })
    .where(and(eq(socialPostTarget.id, targetId), eq(socialPostTarget.status, 'ready_manual')))
    .returning({ postId: socialPostTarget.postId })
  if (!row) return false
  await rollUpPosts(tx, [row.postId])
  return true
}

export const UpdateSocialPostSchema = z.object({
  id: z.uuid(),
  caption: z.string().trim().max(CAPTION_LIMITS.instagram.chars),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  captions: z
    .partialRecord(
      z.enum(SOCIAL_NETWORKS),
      z.string().trim().min(1).max(CAPTION_LIMITS.youtube.chars),
    )
    .default({}),
  /** Absent: keep the time. */
  scheduledAt: z.coerce.date().optional(),
})
export type UpdateSocialPostInput = z.input<typeof UpdateSocialPostSchema>

/**
 * Change the words and time of a post nothing of which has gone out yet. Accounts stay as they
 * are; a held copy (approval, lost access) stays held.
 */
export async function updateSocialPost(
  tx: StoreTx,
  raw: UpdateSocialPostInput,
  now = new Date(),
): Promise<boolean> {
  const input = UpdateSocialPostSchema.parse(raw)
  const [post] = await tx
    .select({ status: socialPost.status, scheduledAt: socialPost.scheduledAt })
    .from(socialPost)
    .where(eq(socialPost.id, input.id))
  if (!post || !['draft', 'needs_approval', 'scheduled'].includes(post.status)) return false
  const targets = await tx
    .select({
      id: socialPostTarget.id,
      status: socialPostTarget.status,
      dueAt: socialPostTarget.dueAt,
      network: socialAccount.network,
    })
    .from(socialPostTarget)
    .leftJoin(socialAccount, eq(socialAccount.id, socialPostTarget.accountId))
    .where(eq(socialPostTarget.postId, input.id))
  if (targets.some((t) => t.status === 'publishing' || t.status === 'published')) return false
  const at = input.scheduledAt ?? post.scheduledAt ?? now
  const dueAt = at > now ? at : now
  await tx
    .update(socialPost)
    .set({ caption: input.caption, hashtags: input.hashtags, scheduledAt: dueAt, updatedAt: now })
    .where(eq(socialPost.id, input.id))
  for (const t of targets) {
    if (t.status !== 'scheduled') continue
    await tx
      .update(socialPostTarget)
      .set({
        captionOverride: t.network ? (input.captions[t.network] ?? null) : null,
        dueAt: t.dueAt ? dueAt : null,
        updatedAt: now,
      })
      .where(eq(socialPostTarget.id, t.id))
  }
  return true
}

/** Home's counts (sent this month, waiting to go, waiting for approval, failed in 30 days) and the Posts tab counts. */
export async function socialStats(tx: StoreTx, now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60_000)
  const [sent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(socialPostTarget)
    .where(
      and(eq(socialPostTarget.status, 'published'), gte(socialPostTarget.publishedAt, monthStart)),
    )
  const byStatus = await tx
    .select({ status: socialPost.status, n: sql<number>`count(*)::int` })
    .from(socialPost)
    .where(inArray(socialPost.status, ['scheduled', 'publishing', 'needs_approval']))
    .groupBy(socialPost.status)
  const [failed] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(socialPostTarget)
    .where(and(eq(socialPostTarget.status, 'failed'), gte(socialPostTarget.updatedAt, monthAgo)))
  const [readyOnX] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(socialPostTarget)
    .where(eq(socialPostTarget.status, 'ready_manual'))
  const count = (s: SocialPostStatus) => Number(byStatus.find((r) => r.status === s)?.n ?? 0)
  // The Posts page's tab counts, over the same statuses each tab lists.
  const allStatuses = [...new Set(Object.values(TAB_STATUSES).flat())]
  const tabRows = await tx
    .select({ status: socialPost.status, n: sql<number>`count(*)::int` })
    .from(socialPost)
    .where(inArray(socialPost.status, allStatuses))
    .groupBy(socialPost.status)
  const tabCount = (tab: Exclude<SocialQueueTab, 'all'>) =>
    TAB_STATUSES[tab].reduce(
      (sum, s) => sum + Number(tabRows.find((r) => r.status === s)?.n ?? 0),
      0,
    )
  return {
    tabs: {
      scheduled: tabCount('scheduled'),
      needs_approval: tabCount('needs_approval'),
      published: tabCount('published'),
      failed: tabCount('failed'),
    },
    publishedThisMonth: Number(sent?.n ?? 0),
    scheduled: count('scheduled') + count('publishing'),
    needsApproval: count('needs_approval'),
    failed: Number(failed?.n ?? 0),
    /** X copies whose time came: waiting for the merchant to tap Post on X. */
    readyOnX: Number(readyOnX?.n ?? 0),
  }
}
