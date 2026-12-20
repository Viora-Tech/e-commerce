import { useRouter } from 'expo-router'
import { Truck } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { cardShadow, ICON_STROKE } from '@/lib/theme'
import AnimatedNumber from './animated-number'
import PressScale from './press-scale'

type NowParcelsProps = { moving: number }

/** The other half of "right now" (Figma V3): parcels the couriers have. */
export default function NowParcels({ moving }: NowParcelsProps) {
  // Hooks
  const { now: copy } = useCopy(homeCopy, homeHi)
  const { colors } = useTheme()
  const router = useRouter()

  // Event handlers
  const handlePress = () =>
    router.push({ pathname: '/shipments', params: { tab: 'transit', at: Date.now() } })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={`${copy.parcels}: ${count(moving)} ${copy.parcelsBody}`}
      onPress={handlePress}
      style={cardShadow(colors)}
      className="h-[10.375rem] justify-between rounded-card bg-surface p-4 active:opacity-90"
    >
      <Text numberOfLines={1} className="font-body-medium text-note text-muted">
        {copy.parcels}
      </Text>
      <AnimatedNumber
        value={moving}
        format={count}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-[2.5rem] leading-[3rem] tracking-title text-ink"
      />
      <View className="h-[1.625rem] justify-center">
        <Truck size={26} color={colors.ink} strokeWidth={ICON_STROKE} />
      </View>
      <Text numberOfLines={1} className="font-body text-small text-muted">
        {copy.parcelsBody}
      </Text>
    </PressScale>
  )
}
