'use client'

import { useEffect, useRef } from 'react'
import { HEADER_LIP } from './blocks-header-styles'

/** How far the page has moved when the bar counts as stuck. */
const STUCK_AFTER_PX = 4

type BlocksHeaderStateProps = {
  /** Draws the line under a header with rounded corners. */
  lip?: boolean | undefined
}

/**
 * What a header that changes as the page scrolls needs to know, and its line under it: it marks the header
 * `data-scrolled` once the page has moved, and publishes how far down the pinned bar reaches as
 * `--header-sticky-height` (a floating bar is pinned a little below the window's top), which a theme's other sticky pieces sit below.
 */
export default function BlocksHeaderState({ lip }: BlocksHeaderStateProps) {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const header = ref.current?.closest('header')
    if (!header) return
    const root = document.documentElement
    const mark = () => header.toggleAttribute('data-scrolled', window.scrollY > STUCK_AFTER_PX)
    const measure = () => {
      const { position, top } = getComputedStyle(header)
      const inset = position === 'sticky' ? Number.parseFloat(top) || 0 : 0
      const reach = Math.round(header.offsetHeight + inset)
      root.style.setProperty('--header-sticky-height', `${reach}px`)
    }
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
  return <span ref={ref} aria-hidden="true" className={lip ? HEADER_LIP : 'hidden'} />
}
