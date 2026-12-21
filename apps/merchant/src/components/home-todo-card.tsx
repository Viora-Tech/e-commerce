import { useRouter } from 'expo-router'
import { IndianRupee, Package, TriangleAlert } from 'lucide-react-native'
import { View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useCodToShip, useLowOnStock, useToShip } from '@/hooks/use-home'
import { useMay } from '@/hooks/use-member'
import type { OrdersTab } from '@/hooks/use-orders'
import { useCodToConfirm } from '@/hooks/use-orders'
import { isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import Divider from './divider'
import ErrorCard from './error-card'
import SkeletonBlock from './skeleton-block'
import StaggerItem from './stagger-item'
import TodoRow from './todo-row'
import TrayCard from './tray-card'

const PLACES = ['ship', 'cod', 'stock']

/**
 * Home's counts, one row each in one card (owner, 21 Dec 2026: not three boxes side by side): orders to ship, COD to confirm, products low on stock; each opens its
 * list. Without the COD & RTO app nobody is asked to confirm, so that row counts COD to ship.
 * A count that could not be read is left out, and the card goes away when nothing is waiting.
 */
export default function HomeTodoCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const orders = useMay('orders.read')
  const toShip = useToShip()
  const low = useLowOnStock()
  const confirm = useCodToConfirm(orders)
  const codToShip = useCodToShip(orders && confirm.data === null)

  // Event handlers
  const handleOrders = (tab: OrdersTab) => () =>
    router.navigate({ pathname: '/orders', params: { tab, at: Date.now() } })
  const handleLow = () =>
    router.navigate({ pathname: '/products', params: { tab: 'low', at: Date.now() } })

  // Early returns
  if (toShip.isLoading || low.isLoading || confirm.isLoading || codToShip.isLoading) {
    return (
      <TrayCard inset="list">
        {PLACES.map((key) => (
          <View key={key} className="min-h-16 flex-row items-center gap-4 px-3">
            <SkeletonBlock className="size-10 rounded-icon" />
            <SkeletonBlock className="h-3 w-1/2 rounded-full" />
          </View>
        ))}
      </TrayCard>
    )
  }
  if (toShip.isError && toShip.data === undefined && isUnsure(toShip.error)) {
    return <ErrorCard message={errorMessage(toShip.error)} onRetry={() => toShip.refetch()} />
  }

  // Render logic
  const noApp = confirm.data === null
  const rows = [
    {
      key: 'ship',
      icon: Package,
      value: toShip.data,
      label: copy.toShip,
      onPress: handleOrders('toShip'),
    },
    {
      key: 'cod',
      icon: IndianRupee,
      value: noApp ? codToShip.data : confirm.data?.length,
      label: noApp ? copy.codToShip : copy.codToConfirm,
      onPress: handleOrders('cod'),
    },
    {
      key: 'stock',
      icon: TriangleAlert,
      value: low.data,
      label: copy.lowOnStock,
      onPress: handleLow,
    },
  ].flatMap(({ value, ...row }) => (value === undefined ? [] : [{ ...row, value }]))
  if (!rows.some((r) => r.value > 0)) return null

  return (
    <TrayCard inset="list">
      {rows.map(({ key, ...row }, i) => (
        <StaggerItem key={key} index={i}>
          {i > 0 ? <Divider inset /> : null}
          <TodoRow {...row} />
        </StaggerItem>
      ))}
    </TrayCard>
  )
}
