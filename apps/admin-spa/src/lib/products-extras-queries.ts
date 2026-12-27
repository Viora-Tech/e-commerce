/**
 * What Products › Gift cards, Pre-orders and Write with AI read before they render: the same
 * calls the Next server pages make (apps/admin/src/app/(admin)/products/{gift-cards,preorders,
 * bulk-write}/**), as React-free query options.
 */
import { siteConfig } from '@commerce/config/site'
import { GIFT_CARD_STATES } from '@/data/gift-cards'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

/** The Gift cards list's first page and the total for the address it opened on. */
export function giftCardsListQuery(search: SearchParams) {
  const query = parseListQuery(search, GIFT_CARD_STATES)
  const input = {
    page: query.page,
    perPage: siteConfig.ui.rowsPerPage.default,
    q: query.query || undefined,
    state: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.giftCards.list(input),
    queryFn: async () => {
      const [result, all] = await Promise.all([
        api.giftCards.list(input),
        api.giftCards.list({ page: 1, perPage: 1 }),
      ])
      return { query, result, allCount: all.total }
    },
  }
}

/** Today's date in the store's time zone (the list carries it), the earliest expiry allowed. */
export function giftCardTodayQuery() {
  return {
    queryKey: queryKeys.giftCards.today,
    queryFn: async () => (await api.giftCards.list({ page: 1, perPage: 1 })).today,
  }
}

/** One gift card; null when missing. */
export function giftCardQuery(id: string) {
  return {
    queryKey: queryKeys.giftCards.detail(id),
    queryFn: async () => (await api.giftCards.get({ id }).catch(orGone)) ?? null,
  }
}

/** Pre-orders overview; it also carries the markets and locations campaign rules pick from. */
export function preordersOverviewQuery() {
  return {
    queryKey: queryKeys.preorders.overview,
    queryFn: () => api.preorders.overview(undefined),
  }
}

/** One pre-order campaign; null when missing (another store's, or a malformed id). */
export function preorderCampaignQuery(id: string) {
  return {
    queryKey: queryKeys.preorders.campaign(id),
    queryFn: async () => (await api.preorders.campaigns.get({ id }).catch(orGone)) ?? null,
  }
}

/** The store's AI status (Write with AI opens only when the bulk writer is on). */
export function aiStatusQuery() {
  return {
    queryKey: queryKeys.ai.status,
    queryFn: () => api.ai.status(undefined).catch(() => null),
  }
}
