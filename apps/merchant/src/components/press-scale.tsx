import type { ReactNode } from 'react'
import {
  type GestureResponderEvent,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { PRESS_SCALE, PRESS_SPRING, tapHaptic } from '@/lib/motion'

type PressScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode
  /** Classes for the pressable itself (NativeWind maps them there). */
  className?: string
  style?: StyleProp<ViewStyle>
  /** Layout of the box that shrinks, e.g. `{ flex: 1 }` for one of a row of tabs. */
  boxStyle?: StyleProp<ViewStyle>
  /** How far it shrinks while held: 0.97 for buttons, 0.98 for cards and rows. */
  scale?: number
  /** A light tap on the phone when pressed, for actions that matter. */
  haptic?: boolean
}

/** A pressable that shrinks a little while held and springs back (docs/conventions.md "Motion"). */
export default function PressScale({
  children,
  className,
  style,
  boxStyle,
  scale = PRESS_SCALE,
  haptic = false,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: PressScaleProps) {
  // Hooks
  const reduced = useReducedMotion()
  const size = useSharedValue(1)
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: size.get() }] }))

  // Event handlers
  const handlePressIn = (e: GestureResponderEvent) => {
    if (!reduced) size.set(withSpring(scale, PRESS_SPRING))
    onPressIn?.(e)
  }

  const handlePressOut = (e: GestureResponderEvent) => {
    size.set(withSpring(1, PRESS_SPRING))
    onPressOut?.(e)
  }

  const handlePress = (e: GestureResponderEvent) => {
    if (haptic) tapHaptic()
    onPress?.(e)
  }

  return (
    <Animated.View style={[boxStyle, animated]}>
      <Pressable
        {...rest}
        disabled={disabled}
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        className={className}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  )
}
