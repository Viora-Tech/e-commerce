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
import ErrorCard from './error-card'
import SkeletonBlock from './skeleton-block'
import StaggerItem from './stagger-item'
import TodoTile from './todo-tile'

const TRAY = 'flex-row gap-2 rounded-tray bg-tray p-[0.3125rem]'
const GROW = { flexGrow: 1 } as const
const PLACES = ['ship', 'cod', 'stock']

/**
 * Home's counts (Figma V3): orders to ship, COD to confirm, products low on stock; each opens its
 * list. Without the COD & RTO app nobody is asked to confirm, so that tile counts COD to ship.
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
      <View className={TRAY}>
        {PLACES.map((key) => (
          <View
            key={key}
            className="min-h-[9.25rem] flex-1 justify-between rounded-card bg-surface p-3.5"
          >
            <SkeletonBlock className="size-8 rounded-[0.6875rem]" />
            <View className="gap-2">
              <SkeletonBlock className="h-5 w-10 rounded-full" />
              <SkeletonBlock className="h-2.5 w-3/4 rounded-full" />
            </View>
          </View>
        ))}
      </View>
    )
  }
  if (toShip.isError && toShip.data === undefined && isUnsure(toShip.error)) {
    return <ErrorCard message={errorMessage(toShip.error)} onRetry={() => toShip.refetch()} />
  }

  // Render logic
  const noApp = confirm.data === null
  const tiles = [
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
  ].flatMap(({ value, ...tile }) => (value === undefined ? [] : [{ ...tile, value }]))
  if (!tiles.some((t) => t.value > 0)) return null

  return (
    <View className={TRAY}>
      {tiles.map(({ key, ...tile }, i) => (
        <View key={key} className="flex-1">
          <StaggerItem index={i} style={GROW}>
            <TodoTile {...tile} />
          </StaggerItem>
        </View>
      ))}
    </View>
  )
}
