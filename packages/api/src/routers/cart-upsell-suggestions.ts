/**
 * The Cart drawer app's Suggestions page (`cartUpsell.suggestion*`): what AI picked for each
 * product, approving and changing it, the Never suggest list, the three switches, and starting
 * or stopping a run. Spread into `cartUpsell.*` by `cart-upsell.ts`. Shoppers see approved picks
 * only, and approving changes the live cart, so saving needs discounts write access like the
 * rest of the app.
 */
import {
  approveAllSuggestions,
  approveSuggestion,
  cancelAiJob,
  getSuggestion,
  keepApprovedSuggestion,
  latestSuggestionRun,
  listSuggestions,
  MAX_EDITED_PICKS,
  MAX_NEVER_SUGGEST,
  permissions,
  SUGGESTION_TABS,
  SuggestionSettingsSchema,
  saveCartUpsellSettings,
  saveEditedSuggestion,
  saveNeverSuggest,
} from '@commerce/core'
import { cartSuggestionsEstimate } from '@commerce/core/ai-runtime'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, canDetached, PAGE_SIZE_MAX } from '../procedures'
import {
  refusedAsPrecondition,
  startSuggestionRun,
  suggestionsState,
} from '../services/cart-suggestions.service'
import { cartUpsellCtx as ctxOf, requireCartUpsell } from './cart-upsell-guard'

export const cartUpsellSuggestions = {
  /** Whether AI is on, the switches, the Never suggest list, the last run and the tab counts. */
  getSuggestions: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    return suggestionsState(ctxOf(context))
  }),

  /** What each kind of run would cost in AI credits, and the credits left this month. */
  estimateSuggestions: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    return cartSuggestionsEstimate(ctxOf(context))
  }),

  /** One tab's products with what the cart offers next to each. */
  listSuggestions: can(permissions.DISCOUNTS_READ)
    .input(
      z.object({
        tab: z.enum(SUGGESTION_TABS),
        page: z.number().int().min(1).default(1),
        perPage: z.number().int().min(1).max(PAGE_SIZE_MAX).default(50),
      }),
    )
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return listSuggestions(ctxOf(context), input)
    }),

  /** One product's suggestions, with what was left out and why. */
  getSuggestion: can(permissions.DISCOUNTS_READ)
    .input(z.object({ productId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const found = await getSuggestion(ctxOf(context), input.productId)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'This product is not on sale.' })
      return found
    }),

  /**
   * Starts AI picking for every product, for five to try, for one, or for the ones left over.
   * Approved and hand-changed products are left out of a full run unless `includeApproved`.
   */
  pickSuggestions: canDetached(permissions.DISCOUNTS_WRITE)
    .input(
      z.object({
        scope: z.enum(['all', 'try', 'one', 'retry']),
        includeApproved: z.boolean().default(false),
        productId: z.uuid().optional(),
      }),
    )
    .handler(({ context, input }) => startSuggestionRun(context, input)),

  /** Stops the run that is going: products picked for so far are kept. */
  stopSuggestions: can(permissions.DISCOUNTS_WRITE).handler(async ({ context }) => {
    await requireCartUpsell(context)
    const run = await latestSuggestionRun(ctxOf(context))
    return {
      stopped: run ? await cancelAiJob(ctxOf(context), run.id, 'cartSuggestions') : false,
    }
  }),

  /** Puts one product's picks in the live cart. */
  approveSuggestion: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ productId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await refusedAsPrecondition(() =>
        approveSuggestion(ctxOf(context), input.productId, context.scope.userId),
      )
      return { ok: true }
    }),

  /** Approves every product in "To check" as of `asOf`; never the ones that need a look. */
  approveAllSuggestions: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ asOf: z.coerce.date() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const approved = await approveAllSuggestions(ctxOf(context), {
        asOf: input.asOf,
        userId: context.scope.userId,
      })
      return { approved }
    }),

  /** Drops newer picks for a product: the approved ones stay in the cart. */
  keepApprovedSuggestion: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ productId: z.uuid() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await keepApprovedSuggestion(ctxOf(context), input.productId)
      return { ok: true }
    }),

  /** Saves the merchant's own list for a product, in order, and puts it in the live cart. */
  saveSuggestion: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ productId: z.uuid(), productIds: z.array(z.uuid()).max(MAX_EDITED_PICKS) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await refusedAsPrecondition(() =>
        saveEditedSuggestion(ctxOf(context), { ...input, userId: context.scope.userId }),
      )
      return { ok: true }
    }),

  /** Replaces the Never suggest list. */
  saveNeverSuggest: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ productIds: z.array(z.uuid()).max(MAX_NEVER_SUGGEST) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return saveNeverSuggest(ctxOf(context), input.productIds)
    }),

  /** Saves the three "How it picks" switches. */
  saveSuggestionSettings: can(permissions.DISCOUNTS_WRITE)
    .input(SuggestionSettingsSchema)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const next = await saveCartUpsellSettings(context.tx, context.scope.storeId, {
        suggestions: input,
      })
      return next.suggestions
    }),
}
