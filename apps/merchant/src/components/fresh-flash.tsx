import { useEffect } from 'react'
import { StyleSheet } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '@/hooks/use-theme'
import { EASE_OUT } from '@/lib/motion'

type FreshFlashProps = {
  /** Corner radius of the row it sits in, in dp (rounded-field is 1.25rem = 20). */
  radius?: number
}

/**
 * A soft accent glow behind a row that just arrived (a new order at the top of the list): it fades
 * in, holds a moment and fades away once. A fade only, so it also plays with reduced motion.
 */
export default function FreshFlash({ radius = 20 }: FreshFlashProps) {
  // Hooks
  const { colors } = useTheme()
  const glow = useSharedValue(0)
  const animated = useAnimatedStyle(() => ({ opacity: glow.get() }))

  useEffect(() => {
    glow.set(
      withSequence(
        withTiming(1, { duration: 220, easing: EASE_OUT }),
        withDelay(900, withTiming(0, { duration: 600, easing: EASE_OUT })),
      ),
    )
  }, [glow])

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: colors.fresh, borderRadius: radius },
        animated,
      ]}
    />
  )
}
