/** SOURCE OF TRUTH: what a "Pick suggestions" run will cost — WHAT: the AI credits for a run, from the real prompt this store would send, the model's real price and, once products have been picked for, the tokens those calls used; and what is left this month / WHY: the merchant sees the cost before starting, and a run the store cannot pay for is refused before it starts. Imports the AI package, so it is exported from `@commerce/core/ai-runtime` */
import {
  aiModel,
  CART_ANSWER_TOKENS,
  CART_SUGGESTIONS_FEATURE,
  CART_SUGGESTIONS_TIER,
  cartSuggestionCreditMillis,
  cartSuggestionPageTokens,
  cartSuggestionSharedTokens,
} from '@commerce/ai'
import { descriptionText } from '@commerce/ai/client'
import { product, type StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { aiAllowanceLeft } from '../ai/quota'
import { loadAiSettings } from '../ai/settings'
import type { StoreContext } from '../context'
import { cartUpsellSettings } from './app-settings'
import { suggestible, suggestionShop } from './suggestion-facts'
import {
  createSuggestionRun,
  keptSuggestionCount,
  latestSuggestionRun,
  measuredSuggestionTokens,
  type SuggestionScope,
  suggestionTargets,
} from './suggestion-runs'

/** Pages read to size the average; a bigger shop is sampled evenly. */
const SAMPLE = 120
/** Finished products before their real token counts replace the expected ones. */
const MEASURED_FROM = 5

export type RunCost = {
  products: number
  /** Whole credits, rounded up. */
  credits: number
  /** Whether what is left this month covers it. */
  fits: boolean
}

export type CartSuggestionsEstimate = {
  all: RunCost
  /** The same run with the approved and hand-changed products in it. */
  allAgain: RunCost
  try: RunCost
  retry: RunCost
  /** Products added since the last run (the worker's "pick for new products too"). */
  added: RunCost
  one: RunCost
  /** Products a full run leaves alone: approved, or changed by hand. */
  kept: number
  /** Whole credits left this month (rounded down); null for a store without a limit. */
  creditsLeft: number | null
  /** True once the numbers rest on calls this store has really made. */
  measured: boolean
}

/** Average tokens of a product's page, over an even sample of the products on sale. */
async function averagePageTokens(
  tx: StoreTx,
  kinds: ReadonlyMap<string, { kinds: string[] }>,
): Promise<number> {
  const rows = await tx
    .select({ id: product.id, title: product.title, description: product.description })
    .from(product)
    .where(suggestible)
    .orderBy(sql`md5(${product.id}::text)`)
    .limit(SAMPLE)
  if (!rows.length) return 0
  const total = rows.reduce(
    (sum, r) =>
      sum +
      cartSuggestionPageTokens({
        id: r.id,
        title: r.title,
        kinds: kinds.get(r.id)?.kinds ?? [],
        description: descriptionText(r.description),
      }),
    0,
  )
  return total / rows.length
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

type ProductCost = { millis: number; tokens: number; measured: boolean }

/** Thousandths of a credit, and tokens, one product costs this store. */
async function costPerProduct(ctx: StoreContext): Promise<ProductCost> {
  const [shop, settings, used] = await Promise.all([
    suggestionShop(ctx.tx),
    cartUpsellSettings(ctx.tx, ctx.storeId),
    measuredSuggestionTokens(ctx),
  ])
  const input =
    cartSuggestionSharedTokens({
      candidates: shop.candidates,
      leaveOutInBox: settings.suggestions.leaveOutInBox,
    }) + (await averagePageTokens(ctx.tx, shop.products))
  const measured = used.length >= MEASURED_FROM
  const cost = (inTokens: number, outTokens: number): ProductCost => ({
    millis: cartSuggestionCreditMillis(inTokens, outTokens),
    tokens: inTokens + outTokens,
    measured,
  })
  if (!measured) return cost(input, CART_ANSWER_TOKENS)
  // How the model really counted this store's text against what we expected, and its real answers.
  const off = sum(used.map((u) => u.inputTokens)) / sum(used.map((u) => u.expectedInput))
  return cost(input * off, sum(used.map((u) => u.outputTokens)) / used.length)
}

export async function cartSuggestionsEstimate(ctx: StoreContext): Promise<CartSuggestionsEstimate> {
  const [{ millis, tokens, measured }, left, kept] = await Promise.all([
    costPerProduct(ctx),
    aiAllowanceLeft(ctx),
    keptSuggestionCount(ctx),
  ])
  const count = async (scope: SuggestionScope, includeApproved = false) =>
    (await suggestionTargets(ctx, { scope, includeApproved })).length
  const cost = (products: number): RunCost => {
    const credits = (products * millis) / 1000
    const enough =
      !left ||
      (credits <= left.credits &&
        products <= (left.calls ?? Infinity) &&
        products * tokens <= (left.tokens ?? Infinity))
    return { products, credits: Math.ceil(credits), fits: products === 0 || enough }
  }
  return {
    all: cost(await count('all')),
    allAgain: cost(await count('all', true)),
    try: cost(await count('try')),
    retry: cost(await count('retry')),
    added: cost(await count('new')),
    one: cost(1),
    kept,
    creditsLeft: left ? Math.floor(left.credits) : null,
    measured,
  }
}

/**
 * "Pick for new products too": creates a run for the products added since the last one, or null
 * when there is nothing to do. Never starts what the store cannot pay for (the products would be
 * marked failed and not taken again), while another run is going, or with AI or the switch off.
 */
export async function startNewProductRun(
  ctx: StoreContext,
): Promise<{ id: string; total: number } | null> {
  const { suggestions } = await cartUpsellSettings(ctx.tx, ctx.storeId)
  if (!suggestions.pickNew) return null
  if (!(await suggestionTargets(ctx, { scope: 'new' })).length) return null
  if (!aiModel(CART_SUGGESTIONS_FEATURE, process.env, CART_SUGGESTIONS_TIER)) return null
  if (!(await loadAiSettings(ctx)).features[CART_SUGGESTIONS_FEATURE]) return null
  const last = await latestSuggestionRun(ctx)
  if (last?.status === 'queued' || last?.status === 'running') return null
  if (!(await cartSuggestionsEstimate(ctx)).added.fits) return null
  return createSuggestionRun(ctx, { scope: 'new', userId: 'system' })
}
