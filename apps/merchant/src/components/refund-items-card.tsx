import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { refundHi } from '@/data/hi/refund'
import { ordersCopy } from '@/data/orders'
import { refundCopy } from '@/data/refund'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { EXTRAS, paidParts, tickedPaise } from '@/lib/refund-plan'
import type { OrderDetail } from '@/lib/types'
import Divider from './divider'
import OrderThumb from './order-thumb'
import PressScale from './press-scale'
import TickBox from './tick-box'
import TrayCard from './tray-card'

type RefundItemsCardProps = {
  order: OrderDetail
  ticked: ReadonlySet<string>
  onTick: (id: string) => void
}

/** What is being refunded (Figma V2): ticking a row adds what the customer paid for it. */
export default function RefundItemsCard({ order, ticked, onTick }: RefundItemsCardProps) {
  // Hooks
  const copy = useCopy(refundCopy, refundHi)
  const { detail } = useCopy(ordersCopy, ordersHi)

  // Render logic
  const { extrasPaise } = paidParts(order)
  const rows = [
    ...order.lines.map((l) => ({
      id: l.id,
      title: l.title ?? '',
      sub: [l.variantTitle, fill(detail.qty, { n: l.quantity })].filter(Boolean).join(' · '),
      thumb: <OrderThumb uri={l.imageUrl} />,
    })),
    ...(extrasPaise > 0 ? [{ id: EXTRAS, title: copy.items.extras, sub: null, thumb: null }] : []),
  ]

  return (
    <TrayCard gapClass="gap-3">
      {rows.map((r, i) => {
        const on = ticked.has(r.id)
        return (
          <Fragment key={r.id}>
            {i > 0 ? <Divider /> : null}
            <PressScale
              scale={CARD_PRESS_SCALE}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => onTick(r.id)}
              className="min-h-11 flex-row items-center gap-3"
            >
              <TickBox on={on} />
              {r.thumb}
              <View className="min-w-0 flex-1 gap-1">
                <Text numberOfLines={2} className="font-body-medium text-body text-ink">
                  {r.title}
                </Text>
                {r.sub ? (
                  <Text numberOfLines={1} className="font-body text-small text-muted">
                    {r.sub}
                  </Text>
                ) : null}
              </View>
              <Text className={`font-body-semibold text-body ${on ? 'text-ink' : 'text-muted'}`}>
                {money(tickedPaise(order, new Set([r.id])))}
              </Text>
            </PressScale>
          </Fragment>
        )
      })}
      <Text className="font-body text-small text-muted">{copy.items.note}</Text>
    </TrayCard>
  )
}
