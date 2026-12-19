import { ExternalLink } from 'lucide-react-native'
import { Linking, Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { ICON_STROKE } from '@/lib/theme'
import type { OrderDetail } from '@/lib/types'
import Divider from './divider'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type OrderShippingCardProps = { order: OrderDetail }

/** Where it goes and how (read only): the address, then the booked courier and AWB. */
export default function OrderShippingCard({ order }: OrderShippingCardProps) {
  // Hooks
  const { detail: copy } = useCopy(ordersCopy, ordersHi)
  const { colors } = useTheme()

  // Event handlers
  const handleTrack = () => {
    if (trackingUrl) Linking.openURL(trackingUrl)
  }

  // Render logic
  const a = order.shippingAddress
  const shipment = order.shipment
  const trackingUrl = shipment?.trackingUrl ?? null
  const place = a ? [a.city, a.stateCode, a.pincode].filter(Boolean).join(', ') : null

  return (
    <TrayCard gapClass="gap-2.5">
      {a ? (
        <>
          <Eyebrow>{copy.shipTo}</Eyebrow>
          <View className="gap-0.5">
            <Text className="font-body-medium text-row text-ink">{a.name}</Text>
            <Text className="font-body text-note text-muted">
              {[a.line1, a.line2].filter(Boolean).join(', ')}
            </Text>
            {place ? <Text className="font-body text-note text-muted">{place}</Text> : null}
            {a.phone ? <Text className="font-body text-note text-muted">{a.phone}</Text> : null}
          </View>
          <Divider />
        </>
      ) : null}
      <Eyebrow>{copy.shipment}</Eyebrow>
      {shipment ? (
        <View className="flex-row items-center gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} className="font-body-medium text-row text-ink">
              {shipment.providerLabel}
            </Text>
            {shipment.waybill ? (
              <Text selectable className="font-body text-note text-muted">
                {fill(copy.awb, { awb: shipment.waybill })}
              </Text>
            ) : null}
          </View>
          {trackingUrl ? (
            <PressScale
              accessibilityRole="link"
              onPress={handleTrack}
              className="flex-row items-center gap-1.5 min-h-11 rounded-full bg-chip px-4 active:opacity-70"
            >
              <Text className="font-body-medium text-note text-ink">{copy.track}</Text>
              <ExternalLink size={14} color={colors.ink} strokeWidth={ICON_STROKE} />
            </PressScale>
          ) : null}
        </View>
      ) : (
        <Text className="font-body text-body text-muted">{copy.noShipment}</Text>
      )}
    </TrayCard>
  )
}
