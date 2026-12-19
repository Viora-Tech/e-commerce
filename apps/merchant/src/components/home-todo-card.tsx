import { useRouter } from 'expo-router'
import { Banknote, PackageX, Truck } from 'lucide-react-native'
import { View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useHomeTodos } from '@/hooks/use-home'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import ErrorCard from './error-card'
import SkeletonBlock from './skeleton-block'
import StaggerItem from './stagger-item'
import TodoTile from './todo-tile'

const TRAY = 'flex-row gap-[0.3125rem] rounded-tray bg-tray p-[0.3125rem]'
const PLACES = ['ship', 'cod', 'stock']

/** Home's counts (Figma V2): orders to ship, COD to ship, products out of stock. */
export default function HomeTodoCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const todos = useHomeTodos()

  // Event handlers
  const handleOrders = () => router.navigate('/orders')

  // Early returns
  if (todos.isPending) {
    return (
      <View className={TRAY}>
        {PLACES.map((key) => (
          <View
            key={key}
            className="min-h-[8.25rem] flex-1 justify-between rounded-card bg-surface p-3.5"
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
  if (todos.isError) {
    return <ErrorCard message={errorMessage(todos.error)} onRetry={() => todos.refetch()} />
  }

  // Render logic
  const { toShip, codToShip, outOfStock } = todos.data
  const tiles = [
    { key: 'ship', icon: Truck, value: toShip, label: copy.toShip, onPress: handleOrders },
    { key: 'cod', icon: Banknote, value: codToShip, label: copy.codToShip, onPress: handleOrders },
    ...(outOfStock === null
      ? []
      : [{ key: 'stock', icon: PackageX, value: outOfStock, label: copy.outOfStock }]),
  ]

  return (
    <View className={TRAY}>
      {tiles.map(({ key, ...tile }, i) => (
        <View key={key} className="flex-1">
          <StaggerItem index={i}>
            <TodoTile {...tile} />
          </StaggerItem>
        </View>
      ))}
    </View>
  )
}
