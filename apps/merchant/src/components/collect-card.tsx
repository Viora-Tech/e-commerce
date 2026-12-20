import { Text, View } from 'react-native'
import { takePaymentHi } from '@/data/hi/take-payment'
import { takePaymentCopy } from '@/data/take-payment'
import { useItemFacts } from '@/hooks/use-item-facts'
import { fill, useCopy } from '@/lib/copy'
import { itemCount } from '@/lib/draft-form'
import { dueOf } from '@/lib/draft-payment'
import type { DraftDetail } from '@/lib/draft-types'
import { money } from '@/lib/format'
import ProductThumb from './product-thumb'
import TrayCard from './tray-card'

type CollectCardProps = { draft: DraftDetail; name: string; edge?: string }

const THUMBS = 3
const thumbLines = (d: DraftDetail) => d.lines.slice(0, THUMBS)

/** "To collect" (Figma V2 Take payment): who, what, and the store's own total of the draft. */
export default function CollectCard({ draft, name, edge }: CollectCardProps) {
  // Hooks
  const copy = useCopy(takePaymentCopy, takePaymentHi)
  const facts = useItemFacts(thumbLines(draft).flatMap((l) => (l.custom ? [] : [l.variantId])))

  // Render logic
  const shown = thumbLines(draft)
  const n = itemCount(draft.lines)
  const items = n === 1 ? copy.itemOne : fill(copy.items, { n })
  const to = draft.shippingAddress
  const place = to ? `${to.city} ${to.pincode}`.trim() : ''
  const credit = draft.storeCreditPaise ?? 0
  const delivery = !to
    ? copy.noDelivery
    : draft.shippingPaise === 0
      ? fill(copy.freeTo, { place })
      : fill(copy.paidTo, { place, amount: money(draft.shippingPaise) })

  return (
    <TrayCard
      inset="hero"
      edge={edge ?? copy.edge}
      gapClass="gap-4"
      strip={
        <View className="flex-1 flex-row items-center gap-3">
          <Text className="min-w-0 flex-1 font-body text-note text-muted">{delivery}</Text>
          <Text className="font-body text-note text-muted">{copy.gst}</Text>
        </View>
      }
    >
      <View className="flex-row items-center gap-3">
        <Text className="min-w-0 flex-1 font-body text-body text-muted">
          {fill(copy.summary, { name, items })}
        </Text>
        <View className="flex-row">
          {shown.map((l, i) => (
            <View
              key={`${l.variantId}-${l.title}`}
              className={`rounded-icon border-2 border-surface ${i > 0 ? '-ml-3' : ''}`}
            >
              <ProductThumb uri={facts[l.variantId]?.imageUrl} size="small" />
            </View>
          ))}
        </View>
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-hero tracking-hero text-ink"
      >
        {money(dueOf(draft))}
      </Text>
      {credit > 0 ? (
        <Text className="font-body text-note text-muted">
          {fill(copy.credit, { amount: money(credit) })}
        </Text>
      ) : null}
    </TrayCard>
  )
}
