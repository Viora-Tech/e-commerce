import { useLocalSearchParams, useRouter } from 'expo-router'
import { Ellipsis, Globe, MapPin, SearchX, UserRound } from 'lucide-react-native'
import { useState } from 'react'
import { Share } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import OrderActionsSheet from '@/components/order-actions-sheet'
import OrderHeroCard from '@/components/order-hero-card'
import OrderItemsCard from '@/components/order-items-card'
import OrderPaymentCard from '@/components/order-payment-card'
import OrderShippingCard from '@/components/order-shipping-card'
import OrderSkeleton from '@/components/order-skeleton'
import OrderTimelineCard from '@/components/order-timeline-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StaggerItem from '@/components/stagger-item'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCan } from '@/hooks/use-member'
import { useOrder } from '@/hooks/use-orders'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { clock, daysAgo, shortDate } from '@/lib/format'
import { canCreateShipment, orderActions } from '@/lib/order-actions'
import { canRefund } from '@/lib/refund-plan'

/** One order (Figma V2): the hero, items and money, payment, shipping, timeline, and its actions. */
export default function OrderScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(ordersCopy, ordersHi)
  const common = useCopy(commonCopy, commonHi)
  const router = useRouter()
  const order = useOrder(id)
  const can = useCan()
  const [menu, setMenu] = useState(false)

  // Event handlers
  const handleShip = () => router.push({ pathname: '/ship/[id]', params: { id } })

  // Render logic
  const o = order.data
  const mayShip = !!o && can('orders.fulfil')
  const canShip = mayShip && canCreateShipment(o)
  const actions = o
    ? orderActions(o, { fulfil: can('orders.fulfil'), write: can('orders.write') })
    : []
  const a = o?.shippingAddress
  const customerId = o?.customer?.id
  const links = [
    ...(customerId && can('customers.read')
      ? [
          {
            key: 'customer',
            icon: UserRound,
            label: copy.detail.viewCustomer,
            onPress: () => router.push({ pathname: '/customer/[id]', params: { id: customerId } }),
          },
        ]
      : []),
    ...(a
      ? [
          {
            key: 'address',
            icon: MapPin,
            label: copy.detail.shareAddress,
            onPress: () => {
              const lines = [
                a.name,
                a.line1,
                a.line2,
                a.city,
                `${a.stateCode} ${a.pincode}`,
                a.phone,
              ]
              Share.share({ message: lines.filter(Boolean).join('\n') }).catch(() => undefined)
            },
          },
        ]
      : []),
    {
      key: 'browser',
      icon: Globe,
      label: common.openBrowser,
      onPress: () => openAdmin(`/orders/${id}`, common.noBrowser),
    },
  ]
  const placed = !o
    ? undefined
    : daysAgo(o.placedAt) === 0
      ? fill(copy.detail.todayAt, { time: clock(o.placedAt) })
      : `${shortDate(o.placedAt)} · ${clock(o.placedAt)}`

  return (
    <Screen
      header={
        <PageHeader
          back
          eyebrow={placed}
          title={o ? `#${o.number}` : ''}
          action={
            o ? (
              <IconButton icon={Ellipsis} label={common.more} onPress={() => setMenu(true)} />
            ) : undefined
          }
        />
      }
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
          <OrderActionsSheet
            order={o}
            actions={actions}
            links={links}
            onRefund={
              can('orders.refund') && canRefund(o)
                ? () => router.push({ pathname: '/refund/[id]', params: { id } })
                : undefined
            }
            open={menu}
            onClose={() => setMenu(false)}
          />
        </>
      ) : null}
    </Screen>
  )
}
