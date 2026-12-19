/** SOURCE OF TRUTH: making a Social posting post — WHAT: a product post (or uploaded pictures and videos) to chosen accounts, now, at a time or after approval, with its link and one target per account / WHY: the composer and the temporary "post now" call share one path */
import { CommerceError } from '@commerce/core/errors'
import { media as mediaTable, type StoreTx } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { networkBlocker } from './connectors'
import { socialMessage } from './copy'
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

export const CreateSocialPostSchema = z
  .object({
    /** The product the post is about; null for a post of uploaded pictures or videos only. */
    productId: z.uuid().nullable().default(null),
    /** Files from the media library, in order; empty: the product's own pictures. */
    mediaIds: z.array(z.uuid()).max(10).default([]),
    /** Held until someone approves it in the queue (approve first). */
    approveFirst: z.boolean().default(false),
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
  .refine((p) => p.productId !== null || p.mediaIds.length > 0, {
    message: 'Pick a product or add a picture or video',
    path: ['mediaIds'],
  })
type CreateSocialPostInput = z.input<typeof CreateSocialPostSchema>

export class SocialPostError extends CommerceError {
  constructor(message: string) {
    super('SOCIAL_POST', message)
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
  const product = input.productId ? await loadPostableProduct(tx, input.productId) : null
  if (input.productId) {
    const reason = unpostableReason(product)
    if (!product || reason) throw new SocialPostError(reason ?? 'product_gone')
  }
  const accounts = await tx
    .select({ id: socialAccount.id, network: socialAccount.network })
    .from(socialAccount)
    .where(and(inArray(socialAccount.id, input.accountIds), eq(socialAccount.status, 'connected')))
  if (accounts.length !== new Set(input.accountIds).size) {
    throw new SocialPostError('account_removed')
  }
  const settings = parseSocialSettings(opts.settings)
  const media: SocialMedia[] = input.mediaIds.length
    ? await uploadedMedia(tx, input.mediaIds)
    : (product?.media ?? [])
        .slice(0, input.pictures)
        .map((m) => ({ mediaId: m.mediaId, kind: m.kind, crop: 'portrait' }))
  if (!media.length) throw new SocialPostError('no_image')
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
      status: input.approveFirst ? 'needs_approval' : 'scheduled',
      createdBy: opts.createdBy,
    })
    .returning({ id: socialPost.id })
  if (!post) throw new SocialPostError('meta_refused')
  // Facebook gets the clickable link; Instagram's caption says "link in bio" instead.
  if (product) {
    const linkUrl = socialProductLink({
      storefrontUrl: opts.storefrontUrl,
      handle: product.handle,
      network: 'facebook',
      postId: post.id,
      utm: settings.utm,
    })
    await tx.update(socialPost).set({ linkUrl }).where(eq(socialPost.id, post.id))
  }
  const targets = await tx
    .insert(socialPostTarget)
    .values(
      accounts.map((a) => ({
        storeId,
        postId: post.id,
        accountId: a.id,
        // Approve first: held with no due time until `approveSocialPost` releases it.
        dueAt: input.approveFirst ? null : dueAt,
        ...(input.approveFirst
          ? { errorCode: 'awaiting_approval', errorMessage: socialMessage('awaiting_approval') }
          : {}),
        captionOverride: input.captions[a.network] ?? null,
      })),
    )
    .returning({ id: socialPostTarget.id })
  return { postId: post.id, targetIds: targets.map((t) => t.id) }
}

/** Uploaded files in the order picked; a video stays a video (no JPEG copy). */
async function uploadedMedia(tx: StoreTx, ids: readonly string[]): Promise<SocialMedia[]> {
  const rows = await tx
    .select({ id: mediaTable.id, contentType: mediaTable.contentType })
    .from(mediaTable)
    .where(inArray(mediaTable.id, [...ids]))
  const byId = new Map(rows.map((r) => [r.id, r.contentType]))
  return ids
    .filter((id) => byId.has(id))
    .map((id) => ({
      mediaId: id,
      kind: byId.get(id)?.startsWith('video/') ? 'video' : 'image',
      crop: 'portrait',
    }))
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
