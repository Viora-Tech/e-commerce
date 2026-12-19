import { useRouter } from 'expo-router'
import { Check, Inbox, Search } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import OrderGroupLabel from '@/components/order-group-label'
import OrderRow from '@/components/order-row'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useFreshIds } from '@/hooks/use-fresh-ids'
import { type OrdersTab, useOrders, useOrderTabCounts, useToShipCount } from '@/hooks/use-orders'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { dayTotals } from '@/lib/day-totals'
import { tabCount } from '@/lib/format'
import { groupByDay } from '@/lib/group-orders'

const TAB_ORDER: OrdersTab[] = ['all', 'toShip', 'cod', 'unpaid']

/** Orders (Figma V2): filter tabs, then the orders grouped by day. */
export default function OrdersScreen() {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const router = useRouter()
  const [tab, setTab] = useState<OrdersTab>('toShip')
  const orders = useOrders(tab)
  const toShip = useToShipCount()
  const counts = useOrderTabCounts()
  const [refreshing, setRefreshing] = useState(false)
  const fresh = useFreshIds(
    orders.data?.pages.flatMap((p) => p.items.map((o) => o.id)) ?? [],
    tab,
    orders.isSuccess,
  )

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([orders.refetch(), toShip.refetch(), counts.refetch()])
    setRefreshing(false)
  }

  // Render logic
  const n = toShip.data ?? 0
  const eyebrow =
    toShip.data === undefined ? '' : n > 0 ? fill(copy.toShipEyebrow, { n }) : copy.nothingToShip
  const items = orders.data?.pages.flatMap((p) => p.items) ?? []
  const groups = groupByDay(items, { today: copy.today, yesterday: copy.yesterday })
  const options = TAB_ORDER.map((value) => ({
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
            <IconButton
              icon={Search}
              label={copy.search}
              onPress={() => router.navigate('/search')}
            />
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <SegmentedTabs options={options} value={tab} onChange={setTab} />
      {orders.isPending ? (
        <SkeletonRows rows={6} />
      ) : orders.isError ? (
        <ErrorCard message={errorMessage(orders.error)} onRetry={() => orders.refetch()} />
      ) : groups.length === 0 ? (
        tab === 'toShip' ? (
          <EmptyCard
            edge={copy.emptyTitle}
            icon={Check}
            title={copy.zeroToShip}
            big
            body={copy.emptyToShip}
            action={{ label: copy.seeAll, onPress: () => setTab('all') }}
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
                    <OrderRow order={o} showTime={g.today} fresh={fresh.has(o.id)} />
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
    </Screen>
  )
}
