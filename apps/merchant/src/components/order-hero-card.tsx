import { MessageCircle, Phone, Truck } from 'lucide-react-native'
import { Linking, Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useTheme } from '@/hooks/use-theme'
import { whatsappNumber } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { dayWords, money, ordinal } from '@/lib/format'
import { promisedBy } from '@/lib/order-events'
import { fulfilmentChip, heroStatus, paidWith, paymentChip, waitsForYes } from '@/lib/order-status'
import { ICON_STROKE } from '@/lib/theme'
import type { OrderDetail } from '@/lib/types'
import AvatarInitial from './avatar-initial'
import Divider from './divider'
import IconButton from './icon-button'
import PillButton from './pill-button'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type OrderHeroCardProps = {
  order: OrderDetail
  /** Left out when there is nothing to ship. */
  onShip?: () => void
}

/** The order page's hero (Figma V2): who ordered, what they paid, its status and what to do. */
export default function OrderHeroCard({ order, onShip }: OrderHeroCardProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const { colors } = useTheme()

  // Event handlers
  const handleCall = () => {
    if (phone) Linking.openURL(`tel:${phone}`)
  }
  const handleWhatsapp = () => {
    if (phone) Linking.openURL(`https://wa.me/${whatsappNumber(phone)}`)
  }

  // Render logic
  const { detail } = copy
  const name = order.customer?.name ?? order.shippingAddress?.name ?? order.email ?? copy.guest
  const phone = order.shippingAddress?.phone ?? order.phone ?? order.customer?.phone ?? null
  const n = order.customerOrderNumber
  const nth =
    n < 1 ? null : n === 1 ? detail.firstOrder : fill(detail.nthOrder, { n, nth: ordinal(n) })
  const sub = [order.shippingAddress?.city, nth].filter(Boolean).join(' · ')

  const facts = {
    ...order,
    toConfirm: waitsForYes(order.codVerification),
    deliveryStatus: order.shipment?.status,
    labelLive: !!order.shipment?.labelUrl,
  }
  const status = heroStatus(facts)
  const pay = paymentChip(facts)
  const method = pay.key === 'paid' ? paidWith(order.payments) : null
  const payLabel = [copy.status[pay.key], method ? detail.methods[method] : null]
    .filter(Boolean)
    .join(' · ')
  const parcel = fulfilmentChip(facts)
  const pieces = order.lines.reduce((sum, line) => sum + line.quantity, 0)
  const shipping = order.shippingPaise > 0 ? money(order.shippingPaise) : detail.free

  const due = promisedBy(order)
  const strip = order.shippingRateName ? (
    <View className="flex-1 flex-row items-center gap-2">
      <Truck size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body text-small text-muted">
        {[order.shippingRateName, due ? fill(detail.arrives, { day: dayWords(due) }) : null]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <Text className="font-body-semibold text-small text-ink">{shipping}</Text>
    </View>
  ) : undefined

  return (
    <TrayCard
      gapClass="gap-4"
      edge={status === 'readyToShip' ? detail.readyToShip : copy.status[status]}
      strip={strip}
    >
      <View className="flex-row items-center gap-3 pt-1">
        <AvatarInitial name={name} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-body-semibold text-lead tracking-name text-ink">
            {name}
          </Text>
          {sub ? (
            <Text numberOfLines={1} className="font-body text-small text-muted">
              {sub}
            </Text>
          ) : null}
        </View>
        {phone ? (
          <View className="flex-row gap-2">
            <IconButton tone="card" icon={Phone} label={detail.call} onPress={handleCall} />
            <IconButton
              tone="card"
              icon={MessageCircle}
              label={detail.whatsapp}
              onPress={handleWhatsapp}
            />
          </View>
        ) : null}
      </View>
      <Divider />
      <View className="gap-0.5">
        <Text className="font-body text-small text-muted">
          {pay.key === 'paid' ? detail.totalPaid : detail.total}
        </Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-amount tracking-hero text-ink"
        >
          {money(order.totalPaise)}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1.5">
          <StatusChip tone={pay.tone} label={payLabel} />
          {order.status === 'cancelled' ? null : (
            <StatusChip tone={parcel.tone} label={copy.status[parcel.key]} />
          )}
          <StatusChip
            tone="idle"
            dot={false}
            label={pieces === 1 ? copy.itemOne : fill(copy.items, { n: pieces })}
          />
        </View>
      </View>
      {onShip ? <PillButton label={detail.createShipment} arrow haptic onPress={onShip} /> : null}
    </TrayCard>
  )
}
