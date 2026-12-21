import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import Animated, { FadeInDown, FadeInUp, LinearTransition } from 'react-native-reanimated'
import { EASE_OUT, ENTER_MS, STAGGER_CAP, STAGGER_MS } from '@/lib/motion'

type StaggerItemProps = {
  children: ReactNode
  /** Place in the list: each row starts a little after the one above, up to STAGGER_CAP. */
  index: number
  /** A row that just arrived at the top (a new order): drops in from above at once. */
  fresh?: boolean
  /** Layout of the item itself, e.g. `{ flexGrow: 1 }` to be as tall as its row. */
  style?: StyleProp<ViewStyle>
}

/** Rows that move up into place get a quick glide too (a new order pushing the list down). */
const SHIFT = LinearTransition.duration(240).easing(EASE_OUT)

/**
 * A list row that fades and slides into place when it first appears, one after another. Reanimated
 * skips the movement when the phone asks for reduced motion.
 */
export default function StaggerItem({ children, index, fresh = false, style }: StaggerItemProps) {
  // Render logic
  const entering = fresh
    ? FadeInUp.duration(ENTER_MS).easing(EASE_OUT)
    : FadeInDown.duration(ENTER_MS)
        .easing(EASE_OUT)
        .delay(Math.min(index, STAGGER_CAP) * STAGGER_MS)

  return (
    <Animated.View entering={entering} layout={SHIFT} style={style}>
      {children}
    </Animated.View>
  )
}
