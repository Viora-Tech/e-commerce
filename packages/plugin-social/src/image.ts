/** SOURCE OF TRUTH: Social posting pictures — WHAT: the `prepareImage` job: each picture of a post gets its own public 4:5 or 1:1 JPEG copy in the store's bucket / WHY: Instagram fetches the picture itself and takes JPEG only; the copy is made once per picture and shape */
import { CommerceError } from '@commerce/core/errors'
import { readCapped, safeFetch } from '@commerce/core/safe-fetch'
import { socialJpeg, socialJpegKey } from '@commerce/core/social-jpeg'
import { media, type StoreTx } from '@commerce/db'
import type { AppHookContext } from '@commerce/plugins'
import { eq, inArray } from 'drizzle-orm'
import { type SocialMedia, socialPost } from './schema'

/** A source picture bigger than this is not copied (the upload pipeline caps masters well below). */
const MAX_SOURCE_BYTES = 25 * 1024 * 1024

class SocialImageError extends CommerceError {
  constructor(message: string) {
    super('SOCIAL_IMAGE', message)
  }
}

type MediaRow = { id: string; key: string | null; url: string }

async function readPostMedia(tx: StoreTx, postId: string) {
  const [post] = await tx
    .select({ media: socialPost.media })
    .from(socialPost)
    .where(eq(socialPost.id, postId))
  if (!post) return null
  const ids = post.media.map((m) => m.mediaId)
  const rows: MediaRow[] = ids.length
    ? await tx
        .select({ id: media.id, key: media.key, url: media.url })
        .from(media)
        .where(inArray(media.id, ids))
    : []
  return { items: post.media, rows: new Map(rows.map((r) => [r.id, r])) }
}

/**
 * Make the JPEG copies a post still lacks and save their keys and URLs on the post. One picture
 * at a time, so a worker holds one decoded image in memory. Idempotent: a copy already in the
 * bucket is reused. Resolves the post's pictures, or null when the post is gone.
 */
export async function preparePostImages(
  ctx: Pick<AppHookContext, 'storeId' | 'inStore' | 'storage'>,
  postId: string,
): Promise<SocialMedia[] | null> {
  const found = await ctx.inStore((tx) => readPostMedia(tx, postId))
  if (!found) return null
  if (found.items.every((m) => m.jpegUrl || m.kind === 'video')) return found.items
  const storage = await ctx.storage()
  const next: SocialMedia[] = []
  for (const item of found.items) {
    // Videos go as uploaded; only pictures need the JPEG copy.
    if (item.jpegUrl || item.kind === 'video') {
      next.push(item)
      continue
    }
    const source = found.rows.get(item.mediaId)
    if (!source) continue // deleted from Files since the post was made: post the others
    const key = socialJpegKey(ctx.storeId, item.mediaId, item.crop)
    if (!(await storage.head(key))) {
      const bytes = source.key ? await storage.get(source.key) : await download(source.url)
      if (!bytes) throw new SocialImageError(`Picture ${item.mediaId} could not be read`)
      await storage.put({
        key,
        body: await socialJpeg(bytes, item.crop),
        contentType: 'image/jpeg',
      })
    }
    next.push({ ...item, jpegKey: key, jpegUrl: storage.publicUrl(key) })
  }
  if (!next.length) throw new SocialImageError('None of the post’s pictures exist any more')
  await ctx.inStore((tx) =>
    tx
      .update(socialPost)
      .set({ media: next, updatedAt: new Date() })
      .where(eq(socialPost.id, postId)),
  )
  return next
}

/** An imported picture that still lives on another CDN (no bucket key). */
async function download(url: string): Promise<Uint8Array | null> {
  const res = await safeFetch(url, { timeoutMs: 30_000 })
  if (!res.ok) {
    await res.body?.cancel()
    return null
  }
  return readCapped(res, MAX_SOURCE_BYTES)
}
