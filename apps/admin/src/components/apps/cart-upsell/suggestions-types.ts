/** The Suggestions pages' shapes, read off the API, and what both pages share. */
import type { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

export type SuggestionsState = Awaited<ReturnType<typeof api.cartUpsell.getSuggestions>>
export type SuggestionsEstimate = Awaited<ReturnType<typeof api.cartUpsell.estimateSuggestions>>
export type SuggestionTab = keyof SuggestionsState['counts']
export type SuggestionListRow = Awaited<
  ReturnType<typeof api.cartUpsell.listSuggestions>
>['items'][number]
export type SuggestionProduct = Awaited<ReturnType<typeof api.cartUpsell.getSuggestion>>

export const SUGGESTIONS_HREF = routes.apps.page('cart-upsell', 'suggestions')

/** How often a page asks how far a run is. */
export const PICKING_POLL_MS = 2_000

/** A run the worker has not finished. */
export function isPicking(run: SuggestionsState['run']): boolean {
  return run?.status === 'queued' || run?.status === 'running'
}
