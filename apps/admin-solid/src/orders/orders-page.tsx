import { ChevronDownIcon, Plus } from '@commerce/ui/icons'
import { keepPreviousData, useQuery } from '@tanstack/solid-query'
import { useNavigate } from '@tanstack/solid-router'
import { createMemo } from 'solid-js'
import { ORDER_LIST_FILTERS, type OrderListFilter, ordersContent, PENDING_UPI } from '@/data/orders'
import { routes } from '@/lib/routes'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import { api } from '~/lib/api'
import { useCopy } from '~/lib/copy'
import { ordersRoute, type OrdersSearch } from '~/router'
import { ButtonLink, buttonVariants } from '~/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '~/ui/dropdown-menu'
import { hasFilters, listInput } from './filters'
import OrdersTable from './orders-table'
import PageHeader from './page-header'

const OLD_ADMIN = 'http://localhost:3200'

/**
 * Orders (apps/admin app/(admin)/orders): header with the counts line, then the table card.
 * The URL holds the tab, search, page and filters; each state is one `orders.listPage` call
 * (rows, tab badges and the to-ship count in one transaction), kept while the next one loads.
 */
export default function OrdersPage() {
  const copy = useCopy(ordersContent)
  const search = ordersRoute.useSearch()
  const navigate = useNavigate({ from: '/orders' })
  const perPage = () => parseRowsPerPage(search().perPage ?? null)
  const input = createMemo(() => listInput(search(), perPage()))
  const list = useQuery(() => ({
    queryKey: ['orders', 'list', input()],
    queryFn: () => api.orders.listPage(input() as never),
    placeholderData: keepPreviousData,
  }))

  const setSearch = (patch: Partial<OrdersSearch>, replace = false) =>
    navigate({ search: (prev: OrdersSearch) => ({ ...prev, ...patch }), replace })

  const counts = () => list.data?.counts
  const tabCounts = (): Partial<Record<OrderListFilter, number>> => ({
    unpaid: counts()?.unpaid,
    unfulfilled: counts()?.unfulfilled,
    [PENDING_UPI]: counts()?.pendingUpi,
  })
  const filtered = () => hasFilters(search()) || Boolean(search().query)

  return (
    <div class="flex w-full flex-col gap-6 px-4 pt-4 pb-6 md:min-h-0 md:flex-1 md:px-6 md:pt-5 md:pb-5">
      <PageHeader
        title={copy.title}
        summary={counts() ? copy.summary(counts()?.all ?? 0, list.data?.readyToShip ?? 0, counts()?.pendingUpi ?? 0) : '\u00a0'}
        actions={
          <>
            <DropdownMenu placement="bottom-end">
              <DropdownMenuTrigger class={buttonVariants({ variant: 'outline' })}>
                {copy.moreActions}
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="min-w-56">
                <DropdownMenuLinkItem href={`${OLD_ADMIN}${routes.orders.drafts()}`}>{copy.menu.drafts}</DropdownMenuLinkItem>
                <DropdownMenuLinkItem href={`${OLD_ADMIN}${routes.orders.abandonedCheckouts()}`}>{copy.menu.abandoned}</DropdownMenuLinkItem>
                <DropdownMenuLinkItem href={`${OLD_ADMIN}${routes.orders.returns()}`}>{copy.menu.returns}</DropdownMenuLinkItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ButtonLink href={`${OLD_ADMIN}${routes.orders.drafts()}/new`}>
              <Plus />
              {copy.addOrder}
            </ButtonLink>
          </>
        }
      />
      <OrdersTable
        rows={list.data?.result.items ?? []}
        total={list.data?.result.total ?? 0}
        loading={list.isPending}
        refetching={list.isFetching && !list.isPending}
        failed={list.isError}
        onRetry={() => list.refetch()}
        search={search()}
        perPage={perPage()}
        onSearch={setSearch}
        views={[
          { value: null, label: copy.tabs.all, count: counts()?.all },
          ...ORDER_LIST_FILTERS.map((s) => ({ value: s, label: copy.tabs[s], count: tabCounts()[s] })),
        ]}
        custom={filtered() ? { label: search().status ? copy.tabs[search().status as OrderListFilter] : copy.customView, count: list.data?.result.total } : undefined}
      />
    </div>
  )
}
