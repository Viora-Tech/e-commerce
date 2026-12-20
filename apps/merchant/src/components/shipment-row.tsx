import { useRouter } from 'expo-router'
import { ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { shipmentChip } from '@/lib/shipment-status'
import type { ShipmentListItem } from '@/lib/shipment-types'
import { ICON_STROKE } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import OrderThumb from './order-thumb'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ShipmentRowProps = { shipment: ShipmentListItem }

/** One parcel: the order and who it goes to, where it is, its courier and AWB. Opens the order. */
export default function ShipmentRow({ shipment }: ShipmentRowProps) {
  // Hooks
  const copy = useCopy(shipmentsCopy, shipmentsHi)
  const { colors } = useTheme()
  const router = useRouter()

  // Event handlers
  const handlePress = () =>
    router.push({ pathname: '/order/[id]', params: { id: shipment.orderId } })

  // Render logic
  const name = shipment.shipToName ?? copy.guest
  const chip = shipmentChip(shipment)
  const courier = shipment.serviceLabel ?? shipment.providerLabel

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
    >
      {shipment.imageUrl ? <OrderThumb uri={shipment.imageUrl} /> : <AvatarInitial name={name} />}
      <View className="min-w-0 flex-1 gap-1">
        <Text
          numberOfLines={1}
          className="font-body-semibold text-row tracking-name text-ink"
        >{`#${shipment.orderNumber} · ${name}`}</Text>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {[courier, shipment.waybill, shipment.city].filter(Boolean).join(' · ')}
        </Text>
        <View className="flex-row pt-0.5">
          <StatusChip tone={chip.tone} label={fill(copy.status[chip.key], { n: chip.days })} />
        </View>
      </View>
      <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
