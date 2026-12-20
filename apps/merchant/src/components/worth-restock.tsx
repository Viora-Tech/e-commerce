import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import type { RestockCard } from '@/lib/home-rules'
import PillButton from './pill-button'
import ProductThumb from './product-thumb'

type WorthRestockProps = {
  card: RestockCard
  /** Units to sell now, and the days they last at the last 30 days' pace. */
  left: number
  days: number
}

/** A best seller that is running out (Figma V3). */
export default function WorthRestock({ card, left, days }: WorthRestockProps) {
  // Hooks
  const { worth: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()

  // Render logic
  const words =
    left === 0
      ? copy.soldOut
      : days === 0
        ? copy.runsOutToday
        : days === 1
          ? copy.runsOutOne
          : copy.runsOut

  return (
    <View className="flex-row items-center gap-3">
      <ProductThumb uri={card.imageUrl} white />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-body-medium text-row tracking-name text-ink">
          {fill(words, { name: card.title, n: count(days) })}
        </Text>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {fill(copy.stock, { left: count(left), sold: count(card.unitsSold) })}
        </Text>
      </View>
      <PillButton
        label={copy.restock}
        hint={copy.restockHint}
        tone="soft"
        size="small"
        onPress={() => router.push({ pathname: '/product/[id]', params: { id: card.productId } })}
      />
    </View>
  )
}
