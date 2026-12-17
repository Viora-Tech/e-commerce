/** SOURCE OF TRUTH: running a bulk AI run — WHAT works through a "Write with AI" run one product at a time: admit and meter each call, suggest search keywords when asked, send the product's facts, photos and keywords to the writer, store the clamped suggestion / WHY the worker (and the API in tests) run bulk AI the same way, never holding a transaction open while a model thinks */
import {
  type AiModel,
  type AiUsage,
  aiModel,
  clampKeywords,
  clampProductCopy,
  descriptionText,
  generateStructured,
  keywordList,
  type ProductCopy,
  ProductCopySchema,
  productWriterContent,
  productWriterInstructions,
  SeoKeywordsSchema,
  type SuggestedKeyword,
  seoKeywordsContent,
  seoKeywordsInstructions,
  writesCopy,
} from '@commerce/ai'
import { product, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { runCartSuggestions } from '../cart-upsell/suggestion-run'
import { productKeywordFacts } from '../seo/keywords'
import { claimNext, finishItem, jobKind, type RunAiJobOptions, stopRun } from './job-steps'
import type { AiJobOptions } from './jobs'
import { writerPhotos } from './photos'
import { productPhotoIds } from './product-fields'
import { type AiAdmission, admitAiCall } from './quota'
import { recordAiUsage } from './usage'

export type { RunAiJobOptions } from './job-steps'

const STOPPED: Record<'feature_off' | 'quota' | 'ai_off', string> = {
  ai_off: 'AI is not switched on for this platform.',
  feature_off: 'Bulk "Write with AI" is turned off in Settings → AI.',
  quota: "Your store has used this month's AI allowance.",
}

type AdmittedCall = { admission: Extract<AiAdmission, { ok: true }>; model: AiModel }

/** Admits and counts one call, or fails the item, stops the run and returns null. */
async function admitCall(opts: RunAiJobOptions, itemId: string): Promise<AdmittedCall | null> {
  const admission = await withStore(opts.db, opts.storeId, (tx) =>
    admitAiCall({ storeId: opts.storeId, tx }, 'bulkWriter'),
  )
  if (!admission.ok) {
    await finishItem(opts, itemId, { error: STOPPED[admission.reason] })
    await stopRun(opts, STOPPED[admission.reason])
    return null
  }
  const model = aiModel('bulkWriter', process.env, admission.tier)
  if (!model) {
    await finishItem(opts, itemId, { error: STOPPED.ai_off })
    await stopRun(opts, STOPPED.ai_off)
    return null
  }
  return { admission, model }
}

/** Adds a call's tokens to the store's month. Never throws: metering must not fail a product. */
async function meter(opts: RunAiJobOptions, month: string, usage: AiUsage): Promise<void> {
  await withStore(opts.db, opts.storeId, (tx) =>
    recordAiUsage({ storeId: opts.storeId, tx }, { month, feature: 'bulkWriter', ...usage }),
  ).catch(() => undefined)
}

/** The product's facts for this run: its row and photos for the copy, and keyword facts. */
async function loadFacts(opts: RunAiJobOptions, productId: string, options: AiJobOptions) {
  return withStore(opts.db, opts.storeId, async (tx) => {
    const [row] = await tx
      .select({
        title: product.title,
        productType: product.productType,
        vendor: product.vendor,
        description: product.description,
        tags: product.tags,
        seoKeywords: product.seoKeywords,
      })
      .from(product)
      .where(eq(product.id, productId))
    if (!row) return null
    const photoIds = writesCopy(options.fields)
      ? ((await productPhotoIds(tx, [productId])).get(productId) ?? [])
      : []
    const photos = await writerPhotos(tx, opts.storeId, photoIds, opts.settingsSecret)
    const keywordFacts = options.fields.includes('keywords')
      ? await productKeywordFacts(tx, opts.storeId, productId)
      : null
    return { row, photos, keywordFacts }
  })
}

/**
 * Works through a run until it is finished, cancelled or out of allowance. Each product is
 * one admitted, metered call per part (keywords, then the copy, which uses the product's own
 * keywords or, when it has none, the ones just suggested); reads and writes each take their
 * own short transaction. A cart suggestions run shares the queue and the tables, and has its
 * own steps (`cart-upsell/suggestion-run.ts`).
 */
export async function runAiJob(opts: RunAiJobOptions): Promise<void> {
  if ((await jobKind(opts)) === 'cartSuggestions') return runCartSuggestions(opts)
  for (;;) {
    if (opts.signal?.aborted) return
    const next = await claimNext(opts)
    if (!next) return
    const { item, userId } = next
    const options = next.options as AiJobOptions
    const facts = await loadFacts(opts, item.productId, options)
    if (!facts) {
      await finishItem(opts, item.id, { error: 'This product no longer exists.' })
      continue
    }
    try {
      let keywords: SuggestedKeyword[] | null = null
      if (facts.keywordFacts) {
        const call = await admitCall(opts, item.id)
        if (!call) return
        const { output, usage } = await generateStructured({
          runtime: {
            storeId: opts.storeId,
            userId,
            plan: call.admission.plan,
            feature: 'bulkWriter',
          },
          model: call.model,
          schema: SeoKeywordsSchema,
          instructions: seoKeywordsInstructions(),
          content: seoKeywordsContent(facts.keywordFacts),
          abortSignal: opts.signal,
        })
        await meter(opts, call.admission.month, usage)
        const seen = facts.keywordFacts.searchQueries.map((q) => q.query)
        keywords = clampKeywords(output, seen)
      }
      let copy: ProductCopy | null = null
      if (writesCopy(options.fields)) {
        const call = await admitCall(opts, item.id)
        if (!call) return
        const steering = facts.row.seoKeywords.length
          ? facts.row.seoKeywords
          : keywordList(keywords ?? [])
        const { output, usage } = await generateStructured({
          runtime: {
            storeId: opts.storeId,
            userId,
            plan: call.admission.plan,
            feature: 'bulkWriter',
          },
          model: call.model,
          schema: ProductCopySchema,
          instructions: productWriterInstructions({
            tone: options.tone,
            language: options.language,
          }),
          content: productWriterContent(
            {
              title: facts.row.title,
              productType: facts.row.productType ?? '',
              vendor: facts.row.vendor ?? '',
              notes: '',
              existingDescription: descriptionText(facts.row.description).slice(0, 5000),
              existingTags: facts.row.tags.slice(0, 50),
              keywords: steering,
            },
            facts.photos,
          ),
          abortSignal: opts.signal,
        })
        await meter(opts, call.admission.month, usage)
        copy = clampProductCopy(output)
      }
      if (!copy && !keywords?.length) {
        await finishItem(opts, item.id, { error: 'The AI suggested no keywords for this product.' })
        continue
      }
      await finishItem(opts, item.id, {
        suggestion: { ...copy, ...(keywords?.length ? { keywords } : {}) },
      })
    } catch {
      await finishItem(opts, item.id, { error: 'The AI writer could not finish this product.' })
    }
  }
}
