import type { LucideIcon } from 'lucide-react-native'
import { useEffect, useRef } from 'react'
import { type LayoutChangeEvent, Text } from 'react-native'
import Animated, {
  FadeIn,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { BOUNCE_SPRING, EASE_OUT } from '@/lib/motion'
import { colors, ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type TabBarItemProps = {
  label: string
  icon: LucideIcon
  on: boolean
  /** The white pill is drawn by the bar and glides; until it is placed the tab paints its own. */
  solid: boolean
  onPress: () => void
  onLayout: (e: LayoutChangeEvent) => void
}

/** Tabs make room for the open one's name with a short glide instead of a jump. */
const RESIZE = LinearTransition.duration(260).easing(EASE_OUT)
const LABEL_IN = FadeIn.duration(180).easing(EASE_OUT)

/** One tab of the floating bar: its icon does a small bounce when the tab opens. */
export default function TabBarItem({
  label,
  icon: Icon,
  on,
  solid,
  onPress,
  onLayout,
}: TabBarItemProps) {
  // Hooks
  const reduced = useReducedMotion()
  const iconScale = useSharedValue(1)
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: iconScale.get() }] }))
  const mounted = useRef(false)

  // The open tab's icon dips and springs back; not on the first paint of the bar.
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    if (!on || reduced) return
    iconScale.set(
      withSequence(
        withTiming(0.8, { duration: 90, easing: EASE_OUT }),
        withSpring(1, BOUNCE_SPRING),
      ),
    )
  }, [on, reduced, iconScale])

  return (
    <Animated.View layout={reduced ? undefined : RESIZE} onLayout={onLayout}>
      <PressScale
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        onPress={onPress}
        className={`flex-row items-center gap-1.5 rounded-full py-2.5 ${on ? 'px-3.5' : 'px-[0.6875rem]'} ${on && solid ? 'bg-white' : ''}`}
      >
        <Animated.View style={iconStyle}>
          <Icon size={19} color={on ? colors.ink : colors.barIcon} strokeWidth={ICON_STROKE} />
        </Animated.View>
        {on ? (
          <Animated.View entering={reduced ? undefined : LABEL_IN}>
            <Text className="font-body-medium text-note text-ink">{label}</Text>
          </Animated.View>
        ) : null}
      </PressScale>
    </Animated.View>
  )
}
