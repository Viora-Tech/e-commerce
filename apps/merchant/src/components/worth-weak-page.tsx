import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useDismissCard } from '@/hooks/use-home-extras'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import type { WeakPageCard } from '@/lib/home-rules'
import PillButton from './pill-button'
import ProductThumb from './product-thumb'

type WorthWeakPageProps = { card: WeakPageCard }

/** A quiet day's one suggestion (Figma V3): a page many open and few buy from. */
export default function WorthWeakPage({ card }: WorthWeakPageProps) {
  // Hooks
  const { worth: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const dismiss = useDismissCard()

  // Render logic
  const words =
    card.addToCarts === 0
      ? copy.weakBodyNone
      : card.addToCarts === 1
        ? copy.weakBodyOne
        : copy.weakBody

  return (
    <View className="gap-3.5">
      <View className="flex-row gap-3.5">
        <ProductThumb uri={card.imageUrl} size="card" white />
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-body-semibold text-row tracking-name text-ink">{copy.weak}</Text>
          <Text className="font-body text-note text-muted">
            {fill(words, {
              name: card.title,
              visits: count(card.sessions),
              baskets: count(card.addToCarts),
            })}
          </Text>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <PillButton
          label={copy.openProduct}
          tone="strong"
          size="small"
          onPress={() => router.push({ pathname: '/product/[id]', params: { id: card.productId } })}
        />
        <PillButton
          label={copy.notNow}
          tone="soft"
          size="small"
          haptic
          onPress={() => dismiss.mutate(card.key)}
        />
      </View>
    </View>
  )
}
