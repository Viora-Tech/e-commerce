/**
 * Social posting caption preview ("Write with AI" in the composer and automation settings,
 * once the screens exist): the captions a product post would get on each chosen network, AI
 * when the product writer's allowance admits it and the answer passes the caption guard, the
 * template otherwise. Nothing is saved. The model runs outside any transaction.
 */
import { socialCaptionProductFacts, writeSocialCaption } from '@commerce/core/ai-runtime'
import { type Db, type StoreTx, withStore } from '@commerce/db'
import {
  CaptionStyleSchema,
  composeCaption,
  loadSocialState,
  mergeCaptions,
  parseCaptionStyle,
  SOCIAL_NETWORKS,
  storeFacts,
} from '@commerce/plugin-social/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import type { StoreScope } from '../procedures'

export const SocialCaptionPreviewSchema = z.object({
  productId: z.uuid(),
  networks: z.array(z.enum(SOCIAL_NETWORKS)).min(1).max(SOCIAL_NETWORKS.length),
  style: CaptionStyleSchema.partial().default({}),
})
export type SocialCaptionPreviewInput = z.input<typeof SocialCaptionPreviewSchema>

export async function previewSocialCaption(
  context: { db: Db; scope: StoreScope },
  raw: SocialCaptionPreviewInput,
  signal?: AbortSignal,
) {
  const input = SocialCaptionPreviewSchema.parse(raw)
  const { storeId, userId } = context.scope
  const inStore = <T>(fn: (tx: StoreTx) => Promise<T>) => withStore(context.db, storeId, fn)
  const ready = await inStore(async (tx) => {
    const state = await loadSocialState(tx, storeId)
    if (!state.installed) return null
    const facts = await socialCaptionProductFacts(tx, input.productId)
    return { settings: state.settings, facts, shop: await storeFacts(tx, storeId) }
  })
  if (!ready) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Social posting app first' })
  }
  if (!ready.facts) throw new ORPCError('NOT_FOUND', { message: 'Product not found' })
  const { settings, facts, shop } = ready
  const style = parseCaptionStyle(input.style)
  const networks = [...new Set(input.networks)]
  const run =
    style.mode === 'ai'
      ? await writeSocialCaption({
          storeId,
          inStore,
          userId,
          signal,
          photoIds: facts.mediaIds,
          input: {
            networks,
            storeName: shop.name,
            brandVoice: settings.brandVoice,
            language: settings.language,
            tone: style.tone,
            emoji: style.emoji,
            hashtagCount: style.hashtagCount,
            cta: style.cta,
            title: facts.title,
            description: facts.description,
            collection: facts.collection,
            includePrice: style.includePrice,
            pricePaise: facts.pricePaise,
            mrpPaise: facts.mrpPaise,
          },
        })
      : null
  const merged = mergeCaptions(
    networks,
    run?.ok ? run.caption : null,
    {
      title: facts.title,
      storeName: shop.name,
      collection: facts.collection,
      pricePaise: facts.pricePaise,
      includePrice: style.includePrice,
      cta: style.cta,
      language: settings.language,
    },
    settings.defaultHashtags,
    style.hashtagCount,
  )
  return {
    captions: merged.captions,
    hashtags: merged.hashtags,
    /** Each network's text as it would be sent (link or "link in bio" and hashtags added). */
    composed: Object.fromEntries(
      networks.map((n) => [
        n,
        composeCaption({ network: n, caption: merged.captions[n], hashtags: merged.hashtags }),
      ]),
    ),
    aiWritten: merged.aiWritten,
    /** Why the template was used: AI off, out of allowance, switched off, or the call failed. */
    templateReason: style.mode === 'template' ? 'template' : run && !run.ok ? run.reason : null,
    /** Networks whose AI caption failed the guard (invented price, offer, stock, delivery). */
    guarded: run?.ok ? run.caption.problems : {},
  }
}
