import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useLatestOrders } from '@/hooks/use-home'
import { useInView } from '@/hooks/use-in-view'
import { useMay } from '@/hooks/use-member'
import { useCodToConfirm } from '@/hooks/use-orders'
import { useCopy } from '@/lib/copy'
import { daysAgo } from '@/lib/format'
import type { ScrollWatch } from '@/lib/scroll-watch'
import Divider from './divider'
import OrderRow from './order-row'
import SectionHead from './section-head'
import SkeletonCard from './skeleton-card'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type HomeLatestOrdersProps = { watch: ScrollWatch }

/** The three newest orders (Figma V3), each drawn as in the Orders tab. */
export default function HomeLatestOrders({ watch }: HomeLatestOrdersProps) {
  // Hooks
  const { latest: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const allowed = useMay('orders.read')
  const { inView, onLayout } = useInView(watch)
  const orders = useLatestOrders(allowed && inView)
  const confirm = useCodToConfirm(allowed && inView)

  // Event handlers
  const handleAll = () =>
    router.navigate({ pathname: '/orders', params: { tab: 'all', at: Date.now() } })

  // Early returns
  if (!allowed || (orders.isError && !orders.data) || orders.data?.length === 0) return null

  return (
    <View onLayout={onLayout} className="gap-2.5">
      <SectionHead title={copy.title} link={copy.all} onPress={handleAll} />
      {orders.data ? (
        <TrayCard inset="list">
          {orders.data.map((o, i) => (
            <StaggerItem key={o.id} index={i}>
              {i > 0 ? <Divider inset /> : null}
              <OrderRow
                order={o}
                showTime={daysAgo(o.placedAt) === 0}
                toConfirm={confirm.data?.includes(o.id)}
              />
            </StaggerItem>
          ))}
        </TrayCard>
      ) : (
        <SkeletonCard heightClass="h-[18rem]" busy={inView} />
      )}
    </View>
  )
}
