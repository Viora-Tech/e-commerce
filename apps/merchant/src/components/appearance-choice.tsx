import { useEffect } from 'react'
import { type LayoutChangeEvent, View } from 'react-native'
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '@/hooks/use-theme'
import { EASE_OUT } from '@/lib/motion'
import PressScale from './press-scale'

type AppearanceChoiceProps = {
  label: string
  on: boolean
  /** The dark pill is drawn by the row; until it is placed the choice paints its own. */
  solid: boolean
  onPress: () => void
  onLayout: (e: LayoutChangeEvent) => void
}

/** Three equal choices in the row. */
const SHARE = { flex: 1 }
/** The word changes colour while the dark pill is on its way, as on the filter tabs. */
const FADE = { duration: 180, easing: EASE_OUT }
/* Reanimated text takes plain styles: text-note (13 dp) in the medium cut. */
const FONT = { fontFamily: 'Geist_500Medium', fontSize: 13 }

/** One of Light · Dark · Phone setting on the Appearance card. */
export default function AppearanceChoice({
  label,
  on,
  solid,
  onPress,
  onLayout,
}: AppearanceChoiceProps) {
  // Hooks
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const lit = useSharedValue(on ? 1 : 0)
  const word = useAnimatedStyle(() => ({
    color: interpolateColor(lit.get(), [0, 1], [colors.ink, colors['on-strong']]),
  }))

  useEffect(() => {
    const next = on ? 1 : 0
    lit.set(reduced ? next : withTiming(next, FADE))
  }, [on, reduced, lit])

  return (
    <View style={SHARE} onLayout={onLayout}>
      <PressScale
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        onPress={onPress}
        className={`min-h-11 items-center justify-center rounded-full px-2 ${on && solid ? 'bg-strong' : ''}`}
      >
        <Animated.Text numberOfLines={1} style={[FONT, word]}>
          {label}
        </Animated.Text>
      </PressScale>
    </View>
  )
}
