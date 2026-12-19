import { useRouter } from 'expo-router'
import { ShoppingBag, ShoppingCart } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import type { LiveEvent } from '@/hooks/use-analytics'
import { useCan } from '@/hooks/use-member'
import { useCopy } from '@/lib/copy'
import { clock, money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type LiveEventRowProps = { event: LiveEvent }

/** The feed names its rows "order-<id>"; a cart has no page in the app. */
const ORDER_ID = /^order-(.+)$/

/** One thing that just happened on the store: an order (opens it) or a cart. */
export default function LiveEventRow({ event }: LiveEventRowProps) {
  // Hooks
  const { live: copy } = useCopy(analyticsCopy, analyticsHi)
  const router = useRouter()
  const can = useCan()

  // Render logic
  const orderId = can('orders.read') ? ORDER_ID.exec(event.id)?.[1] : undefined
  const isOrder = event.kind === 'order'

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole={orderId ? 'button' : undefined}
      disabled={!orderId}
      onPress={
        orderId
          ? () => router.push({ pathname: '/order/[id]', params: { id: orderId } })
          : undefined
      }
      className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
    >
      <IconTile icon={isOrder ? ShoppingBag : ShoppingCart} tone="quiet" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-body-medium text-body text-ink">
          {[isOrder ? copy.order : copy.cart, event.label].filter(Boolean).join(' ')}
        </Text>
        <Text className="font-body text-small text-muted">{clock(event.at)}</Text>
      </View>
      {event.valuePaise === null ? null : (
        <Text className="font-body-semibold text-row text-ink">{money(event.valuePaise)}</Text>
      )}
    </PressScale>
  )
}
