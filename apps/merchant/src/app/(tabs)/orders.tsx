import { Truck } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import { Text } from 'react-native'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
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
import { type OrdersTab, useOrders, useToShipCount } from '@/hooks/use-orders'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { groupByDay } from '@/lib/group-orders'

const TAB_ORDER: OrdersTab[] = ['toShip', 'cod', 'unpaid', 'all']

/** Orders (Figma P2, P20): filter tabs, then the orders grouped by day. */
export default function OrdersScreen() {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const [tab, setTab] = useState<OrdersTab>('toShip')
  const orders = useOrders(tab)
  const toShip = useToShipCount()
  const [refreshing, setRefreshing] = useState(false)
  const fresh = useFreshIds(
    orders.data?.pages.flatMap((p) => p.items.map((o) => o.id)) ?? [],
    tab,
    orders.isSuccess,
  )

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([orders.refetch(), toShip.refetch()])
    setRefreshing(false)
  }

  // Render logic
  const n = toShip.data ?? 0
  const eyebrow =
    toShip.data === undefined ? '' : n > 0 ? fill(copy.toShipEyebrow, { n }) : copy.nothingToShip
  const items = orders.data?.pages.flatMap((p) => p.items) ?? []
  const groups = groupByDay(items, { today: copy.today, yesterday: copy.yesterday })
  const options = TAB_ORDER.map((value) => ({ value, label: copy.tabs[value] }))
  // Each row's place in the whole list, so the entry runs top to bottom across the day groups.
  const place = new Map(items.map((o, i) => [o.id, i]))

  return (
    <Screen
      header={<PageHeader eyebrow={eyebrow} title={copy.title} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <SegmentedTabs options={options} value={tab} onChange={setTab} />
      {orders.isPending ? (
        <>
          <Text className="px-1.5 font-body-medium text-eyebrow tracking-eyebrow text-muted">
            {copy.loading}
          </Text>
          <SkeletonRows rows={4} />
        </>
      ) : orders.isError ? (
        <ErrorCard message={errorMessage(orders.error)} onRetry={() => orders.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyCard
          icon={Truck}
          title={copy.emptyTitle}
          body={tab === 'toShip' ? copy.emptyToShip : copy.emptyOther}
        />
      ) : (
        // Keyed by the tab: switching tabs mounts the list afresh, so its rows come in one
        // after another again instead of the shared orders just staying put.
        <Fragment key={tab}>
          {groups.map((g) => (
            <Fragment key={g.key}>
              <Text className="px-1.5 font-body-medium text-eyebrow tracking-eyebrow text-muted">
                {g.label}
              </Text>
              <TrayCard inset="list">
                {g.items.map((o, i) => (
                  <StaggerItem key={o.id} index={place.get(o.id) ?? 0} fresh={fresh.has(o.id)}>
                    {i > 0 ? <Divider /> : null}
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
