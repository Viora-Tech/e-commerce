'use client'

import { useEffect, useRef } from 'react'

export type KitStickyControlsProps = { position: 'bottom' | 'top' }

/** Slides a `KitSticky` bar in once the shopper is past the first screen, out again above it. */
export default function KitStickyControls({ position }: KitStickyControlsProps) {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const bar = ref.current?.closest<HTMLElement>('[data-kit-sticky]')
    if (!bar) return
    const away = position === 'top' ? '-translate-y-full' : 'translate-y-full'
    const read = () => bar.classList.toggle(away, window.scrollY < window.innerHeight * 0.8)
    read()
    window.addEventListener('scroll', read, { passive: true })
    return () => window.removeEventListener('scroll', read)
  }, [position])

  return <span ref={ref} hidden />
}
