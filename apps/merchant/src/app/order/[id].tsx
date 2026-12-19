import { useLocalSearchParams } from 'expo-router'
import { SearchX } from 'lucide-react-native'
import { Alert } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import OrderHeroCard from '@/components/order-hero-card'
import OrderItemsCard from '@/components/order-items-card'
import OrderPaymentCard from '@/components/order-payment-card'
import OrderShippingCard from '@/components/order-shipping-card'
import OrderSkeleton from '@/components/order-skeleton'
import OrderTimelineCard from '@/components/order-timeline-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StaggerItem from '@/components/stagger-item'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useOrder } from '@/hooks/use-orders'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { clock, daysAgo, shortDate } from '@/lib/format'

/** One order, read only (Figma V2): the hero, items and money, payment, shipping, timeline. */
export default function OrderScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(ordersCopy, ordersHi)
  const order = useOrder(id)

  // Event handlers
  const handleShip = () => Alert.alert(copy.detail.createShipment, copy.detail.shipOnComputer)

  // Render logic
  const o = order.data
  const canShip =
    !!o && o.status !== 'cancelled' && o.fulfillmentStatus === 'unfulfilled' && !o.shipment
  const placed = !o
    ? undefined
    : daysAgo(o.placedAt) === 0
      ? fill(copy.detail.todayAt, { time: clock(o.placedAt) })
      : `${shortDate(o.placedAt)} · ${clock(o.placedAt)}`

  return (
    <Screen
      header={<PageHeader back eyebrow={placed} title={o ? `#${o.number}` : ''} />}
      withTabBar={false}
      refreshing={order.isRefetching}
      onRefresh={() => order.refetch()}
    >
      {order.isPending ? <OrderSkeleton /> : null}
      {order.isError ? (
        <ErrorCard message={errorMessage(order.error)} onRetry={() => order.refetch()} />
      ) : null}
      {order.isSuccess && !o ? <EmptyCard icon={SearchX} title={copy.detail.notFound} /> : null}
      {o ? (
        <>
          <StaggerItem index={0}>
            <OrderHeroCard order={o} onShip={canShip ? handleShip : undefined} />
          </StaggerItem>
          <StaggerItem index={1}>
            <OrderItemsCard order={o} />
          </StaggerItem>
          <StaggerItem index={2}>
            <OrderPaymentCard order={o} />
          </StaggerItem>
          <StaggerItem index={3}>
            <OrderShippingCard order={o} />
          </StaggerItem>
          <StaggerItem index={4}>
            <OrderTimelineCard order={o} />
          </StaggerItem>
        </>
      ) : null}
    </Screen>
  )
}
