'use client'

import { useEffect, useRef } from 'react'
import { HEADER_LIP } from './blocks-header-styles'

/** How far the page has moved when the bar counts as stuck. */
const STUCK_AFTER_PX = 4

/**
 * The line under a header with rounded corners, and what it needs to know: it marks the header
 * `data-scrolled` once the page has moved, and publishes the bar's height as
 * `--header-sticky-height`, which a theme's other sticky pieces sit below.
 */
export default function BlocksHeaderState() {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const header = ref.current?.closest('header')
    if (!header) return
    const root = document.documentElement
    const mark = () => header.toggleAttribute('data-scrolled', window.scrollY > STUCK_AFTER_PX)
    const measure = () =>
      root.style.setProperty('--header-sticky-height', `${Math.round(header.offsetHeight)}px`)
    const size = new ResizeObserver(measure)
    size.observe(header)
    mark()
    window.addEventListener('scroll', mark, { passive: true })
    return () => {
      size.disconnect()
      window.removeEventListener('scroll', mark)
      root.style.removeProperty('--header-sticky-height')
    }
  }, [])

  // Render logic
  return <span ref={ref} aria-hidden="true" className={HEADER_LIP} />
}
