'use client'

import { useEffect, useRef } from 'react'
import { followScroll } from './marquee-follow'

/**
 * Makes the marquee around it answer the page: scrolling down speeds it up, scrolling up turns it
 * round, and it waits while it is off screen. Draws nothing.
 */
export default function KitMarqueeMotion() {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const row = ref.current?.parentElement
    return row ? followScroll(row) : undefined
  }, [])

  return <span ref={ref} hidden />
}
