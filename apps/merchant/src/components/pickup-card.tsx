import { Clock } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { usePickupPhotos } from '@/hooks/use-shipments'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count, shortDate } from '@/lib/format'
import { timeWords } from '@/lib/pickup-days'
import type { PickupGroup } from '@/lib/shipment-types'
import { ICON_STROKE } from '@/lib/theme'
import OrderThumb from './order-thumb'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type PickupCardProps = {
  group: PickupGroup
  /** Left out when the member may not book pickups. */
  onBook?: () => void
}

/** How many parcels wait for one courier to collect, what they are, and Book pickup. */
export default function PickupCard({ group, onBook }: PickupCardProps) {
  // Hooks
  const { pickup: copy } = useCopy(shipmentsCopy, shipmentsHi)
  const { colors } = useTheme()
  const photos = usePickupPhotos(group.parcels.map((p) => p.orderId))

  // Render logic
  const n = group.parcels.length
  const next = group.pickups[0]
  const note = next
    ? fill(copy.joinable, {
        day: shortDate(`${next.scheduledFor}T06:00:00Z`),
        time: timeWords(next.timeFrom),
      })
    : fill(copy.from, { place: [group.place, group.city].filter(Boolean).join(', ') })

  return (
    <TrayCard
      inset="hero"
      gapClass="gap-4"
      edge={copy.edge}
      strip={
        <View className="flex-1 flex-row items-center gap-2">
          <Clock size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-body text-small text-muted">
            {note}
          </Text>
        </View>
      }
    >
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <Text className="font-body-semibold text-hero tracking-hero text-ink">{count(n)}</Text>
          <Text className="font-body text-body text-muted">
            {fill(n === 1 ? copy.readyOne : copy.ready, { courier: group.providerLabel })}
          </Text>
        </View>
        <View className="flex-row">
          {(photos.data ?? []).map((line, i) => (
            <View
              key={line.id}
              className={`rounded-[1.0625rem] border-2 border-surface ${i > 0 ? '-ml-5' : ''}`}
            >
              <OrderThumb uri={line.image} />
            </View>
          ))}
        </View>
      </View>
      {onBook ? <PillButton label={copy.book} arrow haptic onPress={onBook} /> : null}
    </TrayCard>
  )
}
