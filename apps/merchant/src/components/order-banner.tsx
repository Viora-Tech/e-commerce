import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { Text, View } from 'react-native'
import Animated, { SlideInUp, SlideOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useKept } from '@/hooks/use-kept'
import { useTheme } from '@/hooks/use-theme'
import { orderBanner, THIS_PHONE } from '@/lib/alert-state'
import { BRAND } from '@/lib/brand-mark'
import { useCopy } from '@/lib/copy'
import { answerHaptic, CARD_PRESS_SCALE, EASE_OUT, ENTER_MS } from '@/lib/motion'
import { barShadow } from '@/lib/theme'
import BrandMark from './brand-mark'
import PressScale from './press-scale'

const SHOWN_MS = 7000

const hide = () => orderBanner.clear(THIS_PHONE)

/** The new-order banner over any page (Figma V2): slides in from the top, a tap opens the order. */
export default function OrderBanner() {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const { colors } = useTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const shown = useKept(orderBanner, THIS_PHONE)

  useEffect(() => {
    if (!shown) return
    answerHaptic(true)
    const timer = setTimeout(hide, SHOWN_MS)
    return () => clearTimeout(timer)
  }, [shown])

  // Event handlers
  const handleOpen = () => {
    if (!shown) return
    hide()
    router.push({ pathname: '/order/[id]', params: { id: shown.orderId } })
  }

  // Early returns
  if (!shown) return null

  return (
    <Animated.View
      key={shown.orderId}
      entering={SlideInUp.duration(ENTER_MS).easing(EASE_OUT)}
      exiting={SlideOutUp.duration(200).easing(EASE_OUT)}
      style={{ position: 'absolute', top: insets.top + 4, left: 12, right: 12 }}
    >
      <PressScale
        scale={CARD_PRESS_SCALE}
        accessibilityRole="button"
        accessibilityLabel={`${shown.title}, ${shown.body}`}
        accessibilityHint={copy.bannerHint}
        accessibilityLiveRegion="assertive"
        onPress={handleOpen}
        style={barShadow(colors)}
        className="flex-row items-center gap-3 rounded-card bg-bar p-4"
      >
        <View
          style={{ backgroundColor: BRAND.ink }}
          className="size-11 items-center justify-center rounded-icon"
        >
          <BrandMark height={26} color={BRAND.paper} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text
            numberOfLines={1}
            className="font-body-semibold text-row tracking-name text-on-night"
          >
            {shown.title}
          </Text>
          <Text numberOfLines={1} className="font-body text-body text-night-muted">
            {shown.body}
          </Text>
        </View>
        <View className="rounded-full bg-bar-pill px-4 py-2.5">
          <Text className="font-body-semibold text-note text-on-bar-pill">{copy.bannerView}</Text>
        </View>
      </PressScale>
    </Animated.View>
  )
}
