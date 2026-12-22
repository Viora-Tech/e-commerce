import { useEffect, useRef, useState } from 'react'
import { Text, type TextProps } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { COUNT_MS } from '@/lib/motion'
import { TABULAR } from '@/lib/theme'

type AnimatedNumberProps = Omit<TextProps, 'children'> & {
  value: number
  /** Turns the number into words on screen, e.g. money() or count(). */
  format: (value: number) => string
  className?: string
}

/** Ease-out cubic: quick at first, settling on the new value. */
function easeOut(t: number): number {
  return 1 - (1 - t) ** 3
}

/**
 * A number that counts up (or down) to its new value, e.g. today's sales when an order comes in.
 * The first value counts up from 0. With reduced motion it shows the new value at once. Its
 * figures are all one width, so the number does not shake while it counts.
 */
export default function AnimatedNumber({
  value,
  format,
  className,
  style,
  ...rest
}: AnimatedNumberProps) {
  // Hooks
  const reduced = useReducedMotion()
  const [shown, setShown] = useState(reduced ? value : 0)
  const shownRef = useRef(shown)

  useEffect(() => {
    const from = shownRef.current
    if (reduced || from === value) {
      shownRef.current = value
      setShown(value)
      return
    }
    const start = Date.now()
    let frame = 0
    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / COUNT_MS)
      const next = t === 1 ? value : Math.round(from + (value - from) * easeOut(t))
      shownRef.current = next
      setShown(next)
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, reduced])

  return (
    <Text {...rest} style={[TABULAR, style]} className={className}>
      {format(shown)}
    </Text>
  )
}
