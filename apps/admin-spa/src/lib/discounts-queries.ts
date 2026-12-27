/**
 * What the Discounts pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/discounts/**), as React-free query options.
 */
import { siteConfig } from '@commerce/config/site'
import { DISCOUNT_LIFECYCLES } from '@/data/discounts'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

/** The Discounts list's first page, stats and rollout holds for the address it opened on. */
export function discountsListQuery(search: SearchParams) {
  const query = parseListQuery(search, DISCOUNT_LIFECYCLES)
  const input = {
    page: query.page,
    perPage: siteConfig.ui.rowsPerPage.default,
    search: query.query || undefined,
    lifecycle: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.discounts.list(input),
    queryFn: async () => {
      const [result, stats, all, holds] = await Promise.all([
        api.discounts.list(input),
        api.discounts.stats(undefined),
        api.discounts.list({ page: 1, perPage: 1 }),
        // Members without Rollouts: read just see no chips.
        api.rollouts.holds(undefined).catch(() => null),
      ])
      return { query, result, stats, allCount: all.total, holds: holds?.discounts ?? {} }
    },
  }
}

/** One discount, null when missing. */
export function discountDetailQuery(id: string) {
  return {
    queryKey: queryKeys.discounts.detail(id),
    queryFn: async () => (await api.discounts.get({ id }).catch(orGone)) ?? null,
  }
}
