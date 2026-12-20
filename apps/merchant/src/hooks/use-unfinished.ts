import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { isUnsure } from '@/lib/api-error'
import { queryClient } from '@/lib/query-client'
import { useCan } from './use-member'

const PER_PAGE = 25

/** How far back the baskets are read; the hero's figures and the list use the same days. */
export type BasketDays = 7 | 30

type Page = { total: number }
const nextPage = (last: Page, pages: Page[]) =>
  pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined

/** Left checkouts in the last days: how many, the money in them, how many came back. */
export function useBasketStats(days: BasketDays, enabled = true) {
  return useQuery({
    queryKey: ['unfinished', 'stats', days],
    queryFn: () => api.orders.abandonedStats({ days }),
    enabled,
  })
}

export function useBaskets(days: BasketDays, search: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['unfinished', 'baskets', days, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.orders.listAbandoned({
        page: pageParam,
        perPage: PER_PAGE,
        sinceDays: days,
        ...(search ? { search } : {}),
      }),
    getNextPageParam: nextPage,
    enabled,
  })
}

/** Drafts and shoppers' unpaid checkouts, counted apart. */
export function useDraftTiles(enabled: boolean) {
  return useQuery({
    queryKey: ['unfinished', 'draftTiles'],
    queryFn: () => api.orders.draftTiles(),
    enabled,
  })
}

/** `checkout`: a shopper started paying and stopped; `staff`: an order the shop began. */
export function useDrafts(source: 'checkout' | 'staff', search: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['unfinished', 'drafts', source, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.orders.listDrafts({
        page: pageParam,
        perPage: PER_PAGE,
        source,
        ...(search ? { search } : {}),
      }),
    getNextPageParam: nextPage,
    enabled,
  })
}

export type UnfinishedTab = 'left' | 'unpaid' | 'drafts'

/** The Unfinished page's reads: every tab's count, and the list of the open one only. */
export function useUnfinished(tab: UnfinishedTab, days: BasketDays, search: string) {
  const drafts = useCan()('drafts.read')
  const stats = useBasketStats(days)
  const tiles = useDraftTiles(drafts)
  const left = useBaskets(days, search, tab === 'left')
  const unpaid = useDrafts('checkout', search, drafts && tab === 'unpaid')
  const staff = useDrafts('staff', search, drafts && tab === 'drafts')
  const t = tiles.data
  const counts: Record<UnfinishedTab, number | undefined> = {
    left: stats.data?.notRecovered,
    unpaid: t?.checkout,
    drafts: t ? t.total - t.checkout : undefined,
  }
  return {
    /** The role may see drafts and unpaid checkouts. */
    drafts,
    counts,
    list: { left, unpaid, drafts: staff }[tab],
    baskets: tab === 'left' ? (left.data?.pages.flatMap((p) => p.items) ?? []) : [],
    orders:
      tab === 'left'
        ? []
        : ((tab === 'unpaid' ? unpaid : staff).data?.pages ?? []).flatMap((p) => p.items),
  }
}

export function useBasket(id: string) {
  return useQuery({
    queryKey: ['unfinished', 'basket', id],
    queryFn: () => api.orders.getAbandoned({ id }),
    // "Not found" and "not allowed" are answers; only a dropped connection is asked again.
    retry: (tries, err) => tries < 1 && isUnsure(err),
  })
}

/** One unpaid checkout with its pay link, read when its sheet opens. */
export function useUnpaidCheckout(id: string | null) {
  return useQuery({
    queryKey: ['unfinished', 'draft', id],
    queryFn: () => api.orders.getDraft({ id: id ?? '' }),
    enabled: id !== null,
  })
}

/** The reminder email as the shopper would get it. Nothing is sent. */
export function useRecoveryPreview(cartId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['unfinished', 'preview', cartId],
    queryFn: () => api.orders.previewRecovery({ cartId }),
    enabled,
    staleTime: 0,
  })
}

/** The shop's running codes, for "With a code"; which fit the basket is worked out on the page. */
export function useRunningCodes(enabled: boolean) {
  return useQuery({
    queryKey: ['discounts', 'running'],
    queryFn: async () =>
      (
        await api.discounts.list({
          page: 1,
          perPage: 100,
          lifecycle: 'active',
          kinds: ['code'],
          limitReached: false,
        })
      ).items,
    enabled,
  })
}

export const refreshUnfinished = () => queryClient.invalidateQueries({ queryKey: ['unfinished'] })
