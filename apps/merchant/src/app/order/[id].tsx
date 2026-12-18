import { useLocalSearchParams, useRouter } from 'expo-router'
import { ChevronLeft, SearchX } from 'lucide-react-native'
import { Alert, Text, View } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import OrderCustomerCard from '@/components/order-customer-card'
import OrderItemsCard from '@/components/order-items-card'
import OrderPaymentCard from '@/components/order-payment-card'
import OrderShippingCard from '@/components/order-shipping-card'
import OrderStatusLine from '@/components/order-status-line'
import OrderTimelineCard from '@/components/order-timeline-card'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useOrder } from '@/hooks/use-orders'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** One order, read only (Figma P3): status, items and money, customer, payment, shipping, timeline. */
export default function OrderScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const copy = useCopy(ordersCopy, ordersHi)
  const common = useCopy(commonCopy, commonHi)
  const order = useOrder(id)

  // Event handlers
  const handleShip = () => Alert.alert(copy.detail.createShipment, copy.detail.shipOnComputer)

  // Render logic
  const o = order.data
  const canShip =
    !!o && o.status !== 'cancelled' && o.fulfillmentStatus === 'unfulfilled' && !o.shipment
  const header = (
    <View className="flex-row items-center gap-2.5 px-5 pb-2.5 pt-3.5">
      <IconButton icon={ChevronLeft} label={common.back} onPress={() => router.back()} />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body-semibold text-heading text-ink">
        {o ? `#${o.number}` : ''}
      </Text>
    </View>
  )
  const footer = canShip ? (
    <PillButton label={copy.detail.createShipment} arrow onPress={handleShip} />
  ) : undefined

  return (
    <Screen
      header={header}
      footer={footer}
      withTabBar={false}
      refreshing={order.isRefetching}
      onRefresh={() => order.refetch()}
    >
      {order.isPending ? <SkeletonRows rows={3} /> : null}
      {order.isError ? (
        <ErrorCard message={errorMessage(order.error)} onRetry={() => order.refetch()} />
      ) : null}
      {order.isSuccess && !o ? <EmptyCard icon={SearchX} title={copy.detail.notFound} /> : null}
      {o ? (
        <>
          <OrderStatusLine order={o} />
          <OrderItemsCard order={o} />
          <OrderCustomerCard order={o} />
          <OrderPaymentCard order={o} />
          <OrderShippingCard order={o} />
          <OrderTimelineCard order={o} />
        </>
      ) : null}
    </Screen>
  )
}
