import { useRouter } from 'expo-router'
import { Check, Inbox, ListFilter, Search, SearchX } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import { View } from 'react-native'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import OrderGroupLabel from '@/components/order-group-label'
import OrderRow from '@/components/order-row'
import OrdersFilterSheet from '@/components/orders-filter-sheet'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import UnfinishedEntry from '@/components/unfinished-entry'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useAskedTab } from '@/hooks/use-asked-tab'
import { useFreshIds } from '@/hooks/use-fresh-ids'
import {
  ORDERS_TABS,
  type OrdersTab,
  useCodToConfirm,
  useOrders,
  useOrderTabCounts,
  useToShipCount,
} from '@/hooks/use-orders'
import { refreshUnfinished } from '@/hooks/use-unfinished'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { dayTotals } from '@/lib/day-totals'
import { tabCount } from '@/lib/format'
import { groupByDay } from '@/lib/group-orders'
import {
  filterCount,
  filterForTab,
  NO_FILTER,
  needsAllTab,
  type OrderFilter,
} from '@/lib/order-filter'

/** Orders (Figma V2): filter tabs and sheet, then the orders grouped by day. */
export default function OrdersScreen() {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const router = useRouter()
  const [tab, setTab] = useAskedTab<OrdersTab>(ORDERS_TABS, 'toShip')
  const [filter, setFilter] = useState(NO_FILTER)
  const [filtering, setFiltering] = useState(false)
  const orders = useOrders(tab, filter)
  const toShip = useToShipCount()
  const counts = useOrderTabCounts()
  const confirm = useCodToConfirm()
  const [refreshing, setRefreshing] = useState(false)
  const fresh = useFreshIds(
    orders.data?.pages.flatMap((p) => p.items.map((o) => o.id)) ?? [],
    `${tab}-${JSON.stringify(filter)}`,
    orders.isSuccess,
  )

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([
      orders.refetch(),
      toShip.refetch(),
      counts.refetch(),
      confirm.refetch(),
      refreshUnfinished(),
    ])
    setRefreshing(false)
  }
  const handleTab = (next: OrdersTab) => {
    setTab(next)
    setFilter(filterForTab(filter))
  }
  const handleFilter = (next: OrderFilter) => {
    setFilter(next)
    if (needsAllTab(next)) setTab('all')
  }

  // Render logic
  const n = toShip.data ?? 0
  const toConfirm = new Set(confirm.data ?? [])
  const eyebrow =
    toShip.data === undefined
      ? ''
      : [
          n > 0 ? fill(copy.toShipEyebrow, { n }) : copy.nothingToShip,
          toConfirm.size > 0 ? fill(copy.confirmEyebrow, { n: toConfirm.size }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
  const on = filterCount(filter)
  const items = orders.data?.pages.flatMap((p) => p.items) ?? []
  const groups = groupByDay(items, { today: copy.today, yesterday: copy.yesterday })
  const options = ORDERS_TABS.map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(counts.data?.[value]),
  }))
  // Each row's place in the whole list, so the entry runs top to bottom across the day groups.
  const place = new Map(items.map((o, i) => [o.id, i]))

  return (
    <Screen
      header={
        <PageHeader
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <View className="flex-row gap-2">
              <IconButton
                icon={Search}
                label={copy.search}
                onPress={() => router.navigate('/search')}
              />
              <IconButton
                icon={ListFilter}
                label={on > 0 ? fill(copy.filter.openOn, { n: on }) : copy.filter.open}
                dot={on > 0}
                onPress={() => setFiltering(true)}
              />
            </View>
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <UnfinishedEntry />
      <SegmentedTabs options={options} value={tab} onChange={handleTab} />
      {orders.isPending ? (
        <SkeletonRows rows={6} kind="person" />
      ) : orders.isError ? (
        <ErrorCard message={errorMessage(orders.error)} onRetry={() => orders.refetch()} />
      ) : groups.length === 0 ? (
        on > 0 ? (
          <EmptyCard
            icon={SearchX}
            title={copy.filter.none}
            body={copy.filter.noneBody}
            action={{ label: copy.filter.clear, onPress: () => setFilter(NO_FILTER) }}
          />
        ) : tab === 'toShip' ? (
          <EmptyCard
            edge={copy.emptyTitle}
            icon={Check}
            title={copy.zeroToShip}
            big
            body={copy.emptyToShip}
            action={{ label: copy.seeAll, onPress: () => handleTab('all') }}
          />
        ) : (
          <EmptyCard icon={Inbox} title={copy.emptyOther} />
        )
      ) : (
        // Keyed by the tab: switching tabs mounts the list afresh, so its rows come in one
        // after another again instead of the shared orders just staying put.
        <Fragment key={tab}>
          {groups.map((g, at) => (
            <Fragment key={g.key}>
              <OrderGroupLabel
                label={g.label}
                totals={
                  at < groups.length - 1 || !orders.hasNextPage ? dayTotals(g.items) : undefined
                }
              />
              <TrayCard inset="list">
                {g.items.map((o, i) => (
                  <StaggerItem key={o.id} index={place.get(o.id) ?? 0} fresh={fresh.has(o.id)}>
                    {i > 0 ? <Divider inset /> : null}
                    <OrderRow
                      order={o}
                      showTime={g.today}
                      toConfirm={toConfirm.has(o.id)}
                      fresh={fresh.has(o.id)}
                    />
                  </StaggerItem>
                ))}
              </TrayCard>
            </Fragment>
          ))}
        </Fragment>
      )}
      {orders.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={orders.isFetchingNextPage}
          onPress={() => orders.fetchNextPage()}
        />
      ) : null}
      <OrdersFilterSheet
        open={filtering}
        value={filter}
        onChange={handleFilter}
        onClose={() => setFiltering(false)}
      />
    </Screen>
  )
}
