import { MessageCircle, Phone } from 'lucide-react-native'
import { Linking, Pressable, Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { initials } from '@/lib/format'
import { colors, ICON_STROKE } from '@/lib/theme'
import type { OrderDetail } from '@/lib/types'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type OrderCustomerCardProps = { order: OrderDetail }

/** wa.me wants the number with its country code and digits only; Indian 10-digit gets 91. */
function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 ? `91${digits}` : digits
}

/** Who ordered (Figma P3 "CUSTOMER"): initials, name, city and order count, call and WhatsApp. */
export default function OrderCustomerCard({ order }: OrderCustomerCardProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)

  // Event handlers
  const handleCall = () => {
    if (phone) Linking.openURL(`tel:${phone}`)
  }
  const handleWhatsapp = () => {
    if (phone) Linking.openURL(`https://wa.me/${whatsappNumber(phone)}`)
  }

  // Render logic
  const name = order.customer?.name ?? order.shippingAddress?.name ?? order.email ?? copy.guest
  const phone = order.shippingAddress?.phone ?? order.phone ?? order.customer?.phone ?? null
  const orders =
    order.customerOrders === 1
      ? copy.detail.ordersOne
      : fill(copy.detail.ordersCount, { n: order.customerOrders })
  const sub = [order.shippingAddress?.city, order.customerOrders > 0 ? orders : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <TrayCard gapClass="gap-2.5">
      <Eyebrow>{copy.detail.customer}</Eyebrow>
      <View className="flex-row items-center gap-3">
        <View className="size-11 items-center justify-center rounded-full bg-canvas">
          <Text className="font-body-semibold text-body text-ink">{initials(name) || '?'}</Text>
        </View>
        <View className="min-w-0 flex-1 gap-[0.1875rem]">
          <Text numberOfLines={1} className="font-body-medium text-row text-ink">
            {name}
          </Text>
          {sub ? (
            <Text numberOfLines={1} className="font-body text-small text-muted">
              {sub}
            </Text>
          ) : null}
        </View>
        {phone ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.detail.call}
              onPress={handleCall}
              className="size-[2.375rem] items-center justify-center rounded-full bg-canvas active:opacity-70"
            >
              <Phone size={17} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.detail.whatsapp}
              onPress={handleWhatsapp}
              className="size-[2.375rem] items-center justify-center rounded-full bg-canvas active:opacity-70"
            >
              <MessageCircle size={17} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
          </>
        ) : null}
      </View>
    </TrayCard>
  )
}
