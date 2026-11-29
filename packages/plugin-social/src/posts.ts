/** SOURCE OF TRUTH: making a Social posting post — WHAT: a product post to chosen accounts, now or at a time, with its link and one target per account / WHY: the temporary "post now" call (testing on Waimers' accounts) and the composer later share one path */
import type { StoreTx } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { networkBlocker } from './connectors'
import { CAPTION_LIMITS } from './limits'
import { socialProductLink } from './links'
import {
  SOCIAL_NETWORKS,
  type SocialMedia,
  socialAccount,
  socialPost,
  socialPostTarget,
} from './schema'
import { parseSocialSettings } from './settings'
import { loadPostableProduct } from './stock'
import { unpostableReason } from './stock-rules'

export const CreateSocialPostSchema = z.object({
  productId: z.uuid(),
  accountIds: z.array(z.uuid()).min(1).max(10),
  caption: z.string().trim().max(CAPTION_LIMITS.instagram.chars),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  /** A different caption for one network (the base caption goes everywhere else). */
  captions: z
    .partialRecord(
      z.enum(SOCIAL_NETWORKS),
      z.string().trim().min(1).max(CAPTION_LIMITS.youtube.chars),
    )
    .default({}),
  /** Absent: now. */
  scheduledAt: z.coerce.date().optional(),
  /** At most this many of the product's pictures and videos (a carousel above one). */
  pictures: z.number().int().min(1).max(10).default(1),
})
export type CreateSocialPostInput = z.input<typeof CreateSocialPostSchema>

export class SocialPostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SocialPostError'
  }
}

/**
 * Create a manual product post and its targets, due at `scheduledAt` (or now). Refuses a
 * product that cannot be posted and accounts that are not connected. The caller queues the
 * `prepareImage` job; the due sweep publishes when the time comes.
 */
export async function createSocialPost(
  tx: StoreTx,
  storeId: string,
  raw: CreateSocialPostInput,
  opts: { storefrontUrl: string; settings: unknown; createdBy: string | null; now?: Date },
): Promise<{ postId: string; targetIds: string[] }> {
  const input = CreateSocialPostSchema.parse(raw)
  const now = opts.now ?? new Date()
  const product = await loadPostableProduct(tx, input.productId)
  const reason = unpostableReason(product)
  if (!product || reason) throw new SocialPostError(reason ?? 'product_gone')
  const accounts = await tx
    .select({ id: socialAccount.id, network: socialAccount.network })
    .from(socialAccount)
    .where(and(inArray(socialAccount.id, input.accountIds), eq(socialAccount.status, 'connected')))
  if (accounts.length !== new Set(input.accountIds).size) {
    throw new SocialPostError('account_removed')
  }
  const settings = parseSocialSettings(opts.settings)
  const media: SocialMedia[] = product.media
    .slice(0, input.pictures)
    .map((m) => ({ mediaId: m.mediaId, kind: m.kind, crop: 'portrait' }))
  for (const a of accounts) {
    const blocked = networkBlocker(a.network, media)
    if (blocked) throw new SocialPostError(blocked)
  }
  const dueAt = input.scheduledAt && input.scheduledAt > now ? input.scheduledAt : now
  const [post] = await tx
    .insert(socialPost)
    .values({
      storeId,
      productId: input.productId,
      source: 'manual',
      caption: input.caption,
      hashtags: input.hashtags.length ? input.hashtags : settings.defaultHashtags,
      media,
      scheduledAt: dueAt,
      status: 'scheduled',
      createdBy: opts.createdBy,
    })
    .returning({ id: socialPost.id })
  if (!post) throw new SocialPostError('meta_refused')
  // Facebook gets the clickable link; Instagram's caption says "link in bio" instead.
  const linkUrl = socialProductLink({
    storefrontUrl: opts.storefrontUrl,
    handle: product.handle,
    network: 'facebook',
    postId: post.id,
    utm: settings.utm,
  })
  await tx.update(socialPost).set({ linkUrl }).where(eq(socialPost.id, post.id))
  const targets = await tx
    .insert(socialPostTarget)
    .values(
      accounts.map((a) => ({
        storeId,
        postId: post.id,
        accountId: a.id,
        dueAt,
        captionOverride: input.captions[a.network] ?? null,
      })),
    )
    .returning({ id: socialPostTarget.id })
  return { postId: post.id, targetIds: targets.map((t) => t.id) }
}

/** One post and its targets, for checking a test post from localhost. */
export async function getSocialPost(tx: StoreTx, postId: string) {
  const [post] = await tx.select().from(socialPost).where(eq(socialPost.id, postId))
  if (!post) return null
  const targets = await tx
    .select()
    .from(socialPostTarget)
    .where(eq(socialPostTarget.postId, postId))
  return { post, targets }
}
