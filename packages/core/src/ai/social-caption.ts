/** SOURCE OF TRUTH: running the Social posting caption writer — WHAT reads a product's facts for a caption, then admits, meters and makes one caption call (first photo included) and checks the answer with the caption guard / WHY the admin preview, the new-product auto-post and the weekly routine write captions the same way, never holding a transaction open while the model thinks */
import {
  aiModel,
  type CheckedSocialCaption,
  checkSocialCaption,
  descriptionText,
  generateStructured,
  SOCIAL_CAPTION_FEATURE,
  type SocialCaptionInput,
  type SocialCaptionOutput,
  socialCaptionContent,
  socialCaptionInstructions,
  socialCaptionSchema,
} from '@commerce/ai'
import {
  collection,
  collectionProduct,
  product,
  productMedia,
  type StoreTx,
  variant,
} from '@commerce/db'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { writerPhotos } from './photos'
import { admitAiCall } from './quota'
import { recordAiUsage } from './usage'

/** What a caption (AI or template) is written from. */
export type SocialCaptionProductFacts = {
  title: string
  description: string
  collection: string | null
  /** The lowest live variant price, and its MRP, in paise. */
  pricePaise: number | null
  mrpPaise: number | null
  mediaIds: string[]
}

/** The product's title, plain description, first collection, lowest price and pictures. */
export async function socialCaptionProductFacts(
  tx: StoreTx,
  productId: string,
): Promise<SocialCaptionProductFacts | null> {
  const [p] = await tx
    .select({ title: product.title, description: product.description })
    .from(product)
    .where(eq(product.id, productId))
  if (!p) return null
  const [price] = await tx
    .select({ price: variant.pricePaise, mrp: variant.mrpPaise })
    .from(variant)
    .where(
      and(
        eq(variant.productId, productId),
        isNull(variant.archivedAt),
        sql`${variant.pricePaise} is not null`,
      ),
    )
    .orderBy(asc(variant.pricePaise))
    .limit(1)
  const [col] = await tx
    .select({ title: collection.title })
    .from(collectionProduct)
    .innerJoin(collection, eq(collection.id, collectionProduct.collectionId))
    .where(eq(collectionProduct.productId, productId))
    .limit(1)
  const images = await tx
    .select({ mediaId: productMedia.mediaId })
    .from(productMedia)
    .where(eq(productMedia.productId, productId))
    .orderBy(productMedia.position)
  return {
    title: p.title,
    description: descriptionText(p.description),
    collection: col?.title ?? null,
    pricePaise: price?.price ?? null,
    mrpPaise: price?.mrp ?? null,
    mediaIds: images.map((i) => i.mediaId),
  }
}

export type SocialCaptionStop = 'feature_off' | 'quota' | 'ai_off' | 'failed'

export type SocialCaptionRun =
  | { ok: true; caption: CheckedSocialCaption }
  | { ok: false; reason: SocialCaptionStop }

export type WriteSocialCaptionOptions = {
  storeId: string
  /** Runs `fn` in a short store-scoped transaction; called several times, never around the model. */
  inStore: <T>(fn: (tx: StoreTx) => Promise<T>) => Promise<T>
  /** The member asking (admin preview), or 'system' for automations. */
  userId?: string | undefined
  input: SocialCaptionInput
  /** The product's pictures; the first one is sent to the model. */
  photoIds: string[]
  settingsSecret?: string | undefined
  signal?: AbortSignal | undefined
}

/**
 * One metered caption call. Out of allowance, switched off or no AI on the platform: a reason,
 * and the caller writes the template caption. A model error is `failed`, never thrown, so an
 * automation never stops on AI.
 */
export async function writeSocialCaption(
  opts: WriteSocialCaptionOptions,
): Promise<SocialCaptionRun> {
  const { storeId } = opts
  const feature = SOCIAL_CAPTION_FEATURE
  const admission = await opts.inStore((tx) => admitAiCall({ storeId, tx }, feature))
  if (!admission.ok) return { ok: false, reason: admission.reason }
  const model = aiModel(feature, process.env, admission.tier)
  if (!model) return { ok: false, reason: 'ai_off' }
  const photos = await opts
    .inStore((tx) => writerPhotos(tx, storeId, opts.photoIds.slice(0, 1), opts.settingsSecret))
    .catch(() => [])
  try {
    const { output, usage } = await generateStructured({
      runtime: { storeId, userId: opts.userId ?? 'system', plan: admission.plan, feature },
      model,
      schema: socialCaptionSchema(opts.input.networks),
      instructions: socialCaptionInstructions(opts.input),
      content: socialCaptionContent(opts.input, photos),
      abortSignal: opts.signal,
    })
    // Metering never fails a caption.
    await opts
      .inStore((tx) =>
        recordAiUsage(
          { storeId, tx },
          { month: admission.month, feature, tier: admission.tier, ...usage },
        ),
      )
      .catch(() => undefined)
    return { ok: true, caption: checkSocialCaption(output as SocialCaptionOutput, opts.input) }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
