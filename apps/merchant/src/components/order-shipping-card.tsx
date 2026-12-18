import { ExternalLink } from 'lucide-react-native'
import { Linking, Pressable, Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { colors, ICON_STROKE } from '@/lib/theme'
import type { OrderDetail } from '@/lib/types'
import Divider from './divider'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type OrderShippingCardProps = { order: OrderDetail }

/** Where it goes and how (read only): the address, then the booked courier and AWB. */
export default function OrderShippingCard({ order }: OrderShippingCardProps) {
  // Hooks
  const { detail: copy } = useCopy(ordersCopy, ordersHi)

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
            <Pressable
              accessibilityRole="link"
              onPress={handleTrack}
              className="flex-row items-center gap-1.5 rounded-full bg-canvas px-3.5 py-2 active:opacity-70"
            >
              <Text className="font-body-medium text-note text-ink">{copy.track}</Text>
              <ExternalLink size={14} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Text className="font-body text-body text-muted">{copy.noShipment}</Text>
      )}
    </TrayCard>
  )
}
