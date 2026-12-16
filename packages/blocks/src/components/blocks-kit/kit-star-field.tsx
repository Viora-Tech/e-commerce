'use client'

import { useEffect, useRef } from 'react'
import { startStarfield } from '../sections/zero-drift/discord-cta-starfield'

/** The quiet stars, near white whatever the section's colours; the rest are in the accent. */
const PALE = '#f1f1f3'

/**
 * Small stars rising slowly behind a section's blocks, leaning away from the pointer. They move
 * only while the section is on screen, and stand still for visitors who asked for less motion.
 */
export default function KitStarField() {
  // Hooks
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current
    const band = el?.closest<HTMLElement>('[data-bk-root]')
    if (!el || !band) return
    return startStarfield(el, { band, brand: '--primary', other: PALE })
  }, [])

  // Render logic
  return (
    <canvas
      ref={canvas}
      data-slot="stars"
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full!"
    />
  )
}
