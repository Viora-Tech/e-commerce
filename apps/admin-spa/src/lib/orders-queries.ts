/**
 * What the Orders pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/orders/**), as React-free query options.
 */
import { ORDER_LIST_FILTERS } from '@/data/orders'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { orderListFilter } from '@/lib/order-filter'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { shellQuery } from './shell-queries'

/** The store's apps from the shell (`listApps()` in the Next pages); [] when unreadable. */
async function shellApps() {
  const data = await queryClient.ensureQueryData(shellQuery())
  return data.shell?.apps ?? []
}

/** A record that is not there (or a malformed id): null, so the page shows "not found". */
function orMissing(err: unknown): null {
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'NOT_FOUND' || code === 'BAD_REQUEST') return null
  throw err
}

/** The Orders list's first page, tab counts and app actions, read for the address it opened on. */
export function ordersListQuery(search: SearchParams) {
  const query = parseListQuery(search, ORDER_LIST_FILTERS)
  const perPage = parseRowsPerPage(search.perPage)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    ...orderListFilter(query.status),
  }
  return {
    queryKey: queryKeys.orders.listPage(input),
    queryFn: async () => {
      const [page, apps] = await Promise.all([
        api.orders.listPage(input),
        shellApps().catch(() => []),
      ])
      return {
        query,
        perPage,
        result: page.result,
        readyToShip: page.readyToShip,
        appActions: page.appActions,
        automations: apps.some((a) => a.installed && a.id === 'automations'),
        whatsapp: apps.some((a) => a.id === 'whatsapp' && a.connected),
        counts: page.counts,
      }
    },
  }
}

/** One order with the apps' detail cards and order actions (`orders/[id]/page.tsx`). */
export function orderDetailQuery(id: string) {
  return {
    queryKey: queryKeys.orders.detail(id),
    queryFn: async () => {
      const [order, apps, appActions] = await Promise.all([
        api.orders.get({ id }).catch(orMissing),
        shellApps().catch(() => []),
        api.apps.orderActions(undefined).catch(() => []),
      ])
      return {
        order,
        appCards: apps.filter((a) => a.installed && a.admin.orderDetailCard).map((a) => a.id),
        appActions,
        whatsapp: apps.some((a) => a.id === 'whatsapp' && a.connected),
      }
    },
  }
}
