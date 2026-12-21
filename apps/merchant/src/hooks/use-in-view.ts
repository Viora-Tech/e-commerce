import { useEffect, useRef, useState } from 'react'
import type { LayoutChangeEvent } from 'react-native'
import type { ScrollWatch, Span } from '@/lib/scroll-watch'

/** How far below the screen a card starts to load, in dp: about a third of a phone. */
const AHEAD = 280

/**
 * Whether a card is on screen or close to it. Put `onLayout` on the card's own root, which must
 * sit directly in the page. With `once` the answer stays yes: what is loaded stays loaded.
 */
export function useInView(watch: ScrollWatch, once = true) {
  const box = useRef<Span | null>(null)
  const [inView, setInView] = useState(false)

  useEffect(
    () =>
      watch.subscribe(() => {
        if (!box.current) return
        const now = watch.sees(box.current, AHEAD)
        setInView((was) => (once && was) || now)
      }),
    [watch, once],
  )

  const onLayout = (e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout
    const here = { top: y, height }
    box.current = here
    setInView((was) => (once && was) || watch.sees(here, AHEAD))
  }
  return { inView, onLayout }
}
