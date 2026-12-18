import { useRouter } from 'expo-router'
import { Banknote, PackageX, Truck } from 'lucide-react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useHomeTodos } from '@/hooks/use-home'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import Divider from './divider'
import ErrorCard from './error-card'
import MenuRow from './menu-row'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

/** Home's to-do list (Figma P1): orders to ship, COD to ship, products out of stock. */
export default function HomeTodoCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const todos = useHomeTodos()

  // Event handlers
  const handleOrders = () => router.navigate('/orders')

  // Early returns
  if (todos.isPending) return <SkeletonRows rows={3} />
  if (todos.isError) {
    return <ErrorCard message={errorMessage(todos.error)} onRetry={() => todos.refetch()} />
  }

  // Render logic
  const rows = [
    { key: 'ship', icon: Truck, n: todos.data.toShip, label: copy.toShip, onPress: handleOrders },
    {
      key: 'cod',
      icon: Banknote,
      n: todos.data.codToShip,
      label: copy.codToShip,
      onPress: handleOrders,
    },
    ...(todos.data.outOfStock === null
      ? []
      : [
          {
            key: 'stock',
            icon: PackageX,
            n: todos.data.outOfStock,
            label: copy.outOfStock,
            onPress: undefined,
          },
        ]),
  ]

  return (
    <TrayCard inset="list">
      {rows.map((r, i) => (
        <StaggerItem key={r.key} index={i}>
          {i > 0 ? <Divider /> : null}
          <MenuRow icon={r.icon} count={count(r.n)} label={r.label} onPress={r.onPress} />
        </StaggerItem>
      ))}
    </TrayCard>
  )
}
