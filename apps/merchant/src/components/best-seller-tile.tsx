import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { cardShadow } from '@/lib/theme'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'

type BestSellerTileProps = {
  title: string
  imageUrl: string | null
  units: number
  revenuePaise: number
  /** Left out when the role may not open products. */
  onPress?: () => void
}

/** One best seller in the swipe row (Figma V3): its photo, name, units and money. */
export default function BestSellerTile({
  title,
  imageUrl,
  units,
  revenuePaise,
  onPress,
}: BestSellerTileProps) {
  // Hooks
  const { sellers: copy } = useCopy(homeCopy, homeHi)
  const { colors } = useTheme()

  // Render logic
  const sold = fill(copy.sold, { n: count(units), money: money(revenuePaise) })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${title}, ${sold}`}
      disabled={!onPress}
      onPress={onPress}
      style={cardShadow(colors)}
      className="w-[8.875rem] gap-2 rounded-[1.5rem] bg-surface p-1.5 pb-3 active:opacity-90"
    >
      <ProductThumb uri={imageUrl} size="tile" white />
      <View className="gap-0.5 px-1.5">
        <Text numberOfLines={1} className="font-body-semibold text-body tracking-name text-ink">
          {title}
        </Text>
        <Text numberOfLines={1} adjustsFontSizeToFit className="font-body text-small text-muted">
          {sold}
        </Text>
      </View>
    </PressScale>
  )
}
