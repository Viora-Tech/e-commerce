import { View } from 'react-native'
import { useLive } from '@/hooks/use-analytics'
import { useInView } from '@/hooks/use-in-view'
import { useMay } from '@/hooks/use-member'
import { useShipmentCounts } from '@/hooks/use-shipments'
import type { ScrollWatch } from '@/lib/scroll-watch'
import NowParcels from './now-parcels'
import NowVisitors from './now-visitors'

type HomeNowCardProps = { watch: ScrollWatch }

/**
 * Right now (Figma V3): visitors beside parcels on the road. Visitors are asked again every
 * 15 seconds, only while this card is on or near the screen and the app is in front.
 */
export default function HomeNowCard({ watch }: HomeNowCardProps) {
  // Hooks
  const visits = useMay('analytics.read')
  const { inView, onLayout } = useInView(watch, false)
  const live = useLive(visits && inView)
  const parcels = useShipmentCounts(useMay('orders.read'))

  // Render logic
  const moving = parcels.data?.inTransit ?? 0
  const waiting = visits && live.isPending
  const now = visits ? live.data?.visitors : undefined

  // Early returns
  if (!waiting && !now && moving === 0) return null

  return (
    <View
      onLayout={onLayout}
      className="flex-row gap-[0.3125rem] rounded-tray bg-tray p-[0.3125rem]"
    >
      {waiting ? (
        <View className="h-[10.375rem] flex-1 justify-between rounded-card bg-night p-4">
          <View className="h-3 w-3/4 rounded-full bg-night-line" />
          <View className="h-2.5 w-1/2 rounded-full bg-night-line" />
        </View>
      ) : now ? (
        <View className="flex-1">
          <NowVisitors visitors={now} />
        </View>
      ) : null}
      {moving > 0 ? (
        <View className="flex-1">
          <NowParcels moving={moving} />
        </View>
      ) : null}
    </View>
  )
}
