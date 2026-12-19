/** SOURCE OF TRUTH: picking cart suggestions with AI — WHAT: works through a "Suggestions picked by AI" run one product at a time: admit and meter the call, send the product's page, the store's own products and its past-order pairs, check the answer, and save a proposal for the merchant to approve / WHY: the worker (and the API in tests) run it the same way as every bulk AI run, and nothing a model says reaches shoppers from here: only `picks` is written, never `live` */
import {
  aiModel,
  CART_SUGGESTIONS_FEATURE,
  CART_SUGGESTIONS_MAX_OUTPUT_TOKENS,
  CART_SUGGESTIONS_TEMPERATURE,
  CART_SUGGESTIONS_TIER,
  type CartSuggestionInput,
  CartSuggestionsSchema,
  type CheckedCartSuggestions,
  cartSuggestionPageTokens,
  cartSuggestionSharedTokens,
  cartSuggestionsContent,
  cartSuggestionsInstructions,
  checkCartSuggestions,
  generateStructured,
} from '@commerce/ai'
import { aiJobItem, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { and, eq } from 'drizzle-orm'
import { claimNext, finishItem, type RunAiJobOptions, stopRun } from '../ai/job-steps'
import { admitAiCall } from '../ai/quota'
import { recordAiUsage } from '../ai/usage'
import { cartUpsellSettings } from './app-settings'
import {
  boughtTogether,
  type SuggestionShop,
  suggestionPage,
  suggestionShop,
} from './suggestion-facts'
import type { CartSuggestionRunOptions, MeasuredTokens } from './suggestion-runs'
import { saveProposal } from './suggestions'

const STOPPED = {
  ai_off: 'AI is not switched on for this platform.',
  feature_off: 'Writing for many products with AI is turned off in Settings → AI.',
  quota: "Your store has used this month's AI credits.",
} as const

/** Products between reads of the shop's list: a run sees a product taken off sale soon enough. */
const REREAD_EVERY = 25

/** A crash leaves its product `running`; a run that starts again takes it from the beginning. */
async function retakeInterrupted(opts: RunAiJobOptions): Promise<void> {
  await withStore(opts.db, opts.storeId, (tx) =>
    tx
      .update(aiJobItem)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(eq(aiJobItem.jobId, opts.jobId), eq(aiJobItem.status, 'running'))),
  )
}

/** What this product's call sends, or null when it is no longer on sale. */
async function loadInput(
  opts: RunAiJobOptions,
  shop: SuggestionShop,
  productId: string,
): Promise<CartSuggestionInput | null> {
  return withStore(opts.db, opts.storeId, async (tx) => {
    const page = await suggestionPage(tx, productId)
    if (!page) return null
    const { suggestions } = await cartUpsellSettings(tx, opts.storeId)
    return {
      product: { id: productId, ...page, kinds: shop.products.get(productId)?.kinds ?? [] },
      candidates: shop.candidates,
      together: suggestions.usePastOrders ? await boughtTogether(tx, productId) : [],
      leaveOutInBox: suggestions.leaveOutInBox,
    }
  })
}

export async function runCartSuggestions(opts: RunAiJobOptions): Promise<void> {
  await retakeInterrupted(opts)
  let shop: SuggestionShop | null = null
  for (let n = 0; ; n++) {
    if (opts.signal?.aborted) return
    const next = await claimNext(opts)
    if (!next) return
    const { item, userId } = next
    const { includeApproved } = next.options as CartSuggestionRunOptions
    try {
      if (!shop || n % REREAD_EVERY === 0) {
        shop = await withStore(opts.db, opts.storeId, suggestionShop)
      }
      const input = await loadInput(opts, shop, item.productId)
      if (!input) {
        await finishItem(opts, item.id, { error: 'This product is not on sale any more.' })
        continue
      }
      const admission = await withStore(opts.db, opts.storeId, (tx) =>
        admitAiCall(
          { storeId: opts.storeId, tx },
          CART_SUGGESTIONS_FEATURE,
          new Date(),
          CART_SUGGESTIONS_TIER,
        ),
      )
      const model = admission.ok
        ? aiModel(CART_SUGGESTIONS_FEATURE, process.env, admission.tier)
        : null
      if (!admission.ok || !model) {
        const why = STOPPED[admission.ok ? 'ai_off' : admission.reason]
        await finishItem(opts, item.id, { error: why })
        await stopRun(opts, why)
        return
      }
      const { output, usage } = await generateStructured({
        runtime: {
          storeId: opts.storeId,
          userId,
          plan: admission.plan,
          feature: CART_SUGGESTIONS_FEATURE,
        },
        model,
        schema: CartSuggestionsSchema,
        instructions: cartSuggestionsInstructions(input),
        content: cartSuggestionsContent(input),
        abortSignal: opts.signal,
        maxOutputTokens: CART_SUGGESTIONS_MAX_OUTPUT_TOKENS,
        temperature: CART_SUGGESTIONS_TEMPERATURE,
      })
      // Metering must not fail a product.
      await withStore(opts.db, opts.storeId, (tx) =>
        recordAiUsage(
          { storeId: opts.storeId, tx },
          {
            month: admission.month,
            feature: CART_SUGGESTIONS_FEATURE,
            tier: admission.tier,
            ...usage,
          },
        ),
      ).catch(() => undefined)
      await save(opts, item.productId, checkCartSuggestions(output, input), includeApproved)
      const measured: MeasuredTokens = {
        ...usage,
        expectedInput: cartSuggestionSharedTokens(input) + cartSuggestionPageTokens(input.product),
      }
      await finishItem(opts, item.id, { suggestion: measured })
    } catch (err) {
      logger.warn('cart suggestions: a product failed', {
        storeId: opts.storeId,
        productId: item.productId,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      })
      await finishItem(opts, item.id, { error: 'AI could not finish this product.' })
    }
  }
}

const save = (
  opts: RunAiJobOptions,
  productId: string,
  answer: CheckedCartSuggestions,
  includeApproved: boolean,
) =>
  withStore(opts.db, opts.storeId, (tx) =>
    saveProposal({ storeId: opts.storeId, tx }, productId, answer, includeApproved),
  )
